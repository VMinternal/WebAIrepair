import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class AiService implements OnModuleInit {
  private readonly logger = new Logger(AiService.name);
  private pipeline: any;
  private readonly ollamaEndpoint = 'http://localhost:11434/api/chat';

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    this.logger.log('⏳ Loading local AI Embedding model (multilingual-e5-base)...');
    
    // Dynamic import to avoid conflicts between NestJS ESM and CommonJS.
    const { pipeline } = await import('@xenova/transformers');
    
    // Download the model from Hugging Face and run it completely locally.
    this.pipeline = await pipeline('feature-extraction', 'Xenova/multilingual-e5-base');
    
    this.logger.log('✅ AI model loaded successfully and ready to run locally!');
  }

  // Convert text into a 768-dimensional vector array
  async generateEmbedding(text: string, isQuery: boolean = false): Promise<number[]> {
    const prefix = isQuery ? 'query: ' : 'passage: ';
    const formattedText = `${prefix}${text}`;

    const output = await this.pipeline(formattedText, {
      pooling: 'mean',
      normalize: true,
    });

    return Array.from(output.data);
  }

  // Retrieve Vector DB statistics and model status
  async getStatus() {
    const totalSymptomsRes = await this.dataSource.query(
      `SELECT COUNT(*)::int AS count FROM symptoms`
    );
    const indexedVectorsRes = await this.dataSource.query(
      `SELECT COUNT(*)::int AS count FROM vectors`
    );

    const totalSymptoms = totalSymptomsRes[0]?.count || 0;
    const indexedVectors = indexedVectorsRes[0]?.count || 0;

    return {
      modelName: 'Xenova/multilingual-e5-base',
      dimensions: 768,
      status: this.pipeline ? 'READY' : 'LOADING',
      totalSymptoms,
      indexedVectors,
      unindexedSymptoms: Math.max(0, totalSymptoms - indexedVectors),
    };
  }

  // Synchronize unindexed symptoms with vector embeddings
  async syncMissingEmbeddings() {
    const unindexedSymptoms = await this.dataSource.query(`
      SELECT s.id, s.content
      FROM symptoms s
      LEFT JOIN vectors v ON s.id = v.symptom_id
      WHERE v.id IS NULL
    `);

    let processed = 0;
    for (const symptom of unindexedSymptoms) {
      if (!symptom.content) continue;

      const vector = await this.generateEmbedding(symptom.content, false);
      const vectorString = `[${vector.join(',')}]`;

      await this.dataSource.query(
        `INSERT INTO vectors (id, symptom_id, embedding) VALUES (gen_random_uuid(), $1, $2::vector)`,
        [symptom.id, vectorString]
      );
      processed++;
    }

    return {
      message: `Successfully synchronized ${processed} symptom(s).`,
      processed,
    };
  }

  // Re-index the entire vectors table from scratch using the symptoms table
  async reindexAll() {
    await this.dataSource.query(`TRUNCATE TABLE vectors`);

    const symptoms = await this.dataSource.query(`SELECT id, content FROM symptoms`);

    let processed = 0;
    for (const symptom of symptoms) {
      const textToEmbed = symptom.content;
      if (!textToEmbed || textToEmbed.trim() === '') continue;

      const vector = await this.generateEmbedding(textToEmbed, false);
      const vectorString = `[${vector.join(',')}]`;

      await this.dataSource.query(
        `INSERT INTO vectors (id, symptom_id, embedding) VALUES (gen_random_uuid(), $1, $2::vector)`,
        [symptom.id, vectorString]
      );
      processed++;
    }

    return {
      message: `Fully re-indexed ${processed} symptom vector(s).`,
      processed,
    };
  }

  // Diagnostic search using Cosine Similarity
  async testSearch(queryText: string, topK: number = 5, minSimilarity: number = 0.5) {
    const normalizedMinSimilarity = minSimilarity > 1 ? minSimilarity / 100 : minSimilarity;

    const queryVector = await this.generateEmbedding(queryText, true);
    const vectorString = `[${queryVector.join(',')}]`;

    const results = await this.dataSource.query(
      `
      SELECT 
        s.id AS symptom_id, 
        s.content AS symptom_description,
        s.issue_id AS issue_id,
        i.title AS issue_title,
        1 - (v.embedding <=> $1::vector) AS similarity
      FROM symptoms s
      INNER JOIN vectors v ON v.symptom_id = s.id
      LEFT JOIN issues i ON i.id = s.issue_id
      WHERE 1 - (v.embedding <=> $1::vector) >= $2
      ORDER BY similarity DESC
      LIMIT $3
      `,
      [vectorString, normalizedMinSimilarity, topK]
    );

    return {
      queryText,
      resultCount: results.length,
      matches: results.map((r: any) => ({
        symptomId: r.symptom_id,
        description: r.symptom_description,
        issueId: r.issue_id,
        issueTitle: r.issue_title,
        similarity: parseFloat((r.similarity * 100).toFixed(2)),
      })),
    };
  }

  // Generate diagnostic replies using Local AI (Ollama + RAG)
  async generateDiagnosticReply(userMessage: string): Promise<string> {
    // Search vector database for relevant issue information
    const searchResult = await this.testSearch(userMessage, 3, 0.4);

    let context = 'No matching error data found in the database.';
    if (searchResult.matches && searchResult.matches.length > 0) {
      context = searchResult.matches
        .map(
          (m, index) =>
            `${index + 1}. Issue Title: ${m.issueTitle || 'Undetermined'} - Description: ${m.description} (Match Rate: ${m.similarity}%)`
        )
        .join('\n');
    }

    // Create system prompt with context from the database
    const systemPrompt = `You are a helpful and expert technical support AI assistant for the WebAI Repair shop.

DIAGNOSTIC DATA FROM THE SYSTEM:
${context}

COMMUNICATION GUIDELINES:
- Be friendly, professional, and natural in your conversation.
- DO NOT use robotic or canned phrases.
- Use the DIAGNOSTIC DATA above to provide the customer with potential root causes and preliminary solutions.
- If no matching issue is found in the data, politely advise the user and suggest scheduling an appointment with a technician.
- Use **bold keywords** for key information.`;

    // Extract response from Local AI (Ollama)
    try {
      const response = await fetch(this.ollamaEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'qwen2.5', // Or any local model you pulled (e.g., qwen2.5, llama3.2, etc.)
          stream: false,
          options: {
            temperature: 0.7,
          },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
        }),
      });

      if (!response.ok) {
        throw new Error(`Ollama Server Error: ${response.statusText}`);
      }

      const data = await response.json();
      return data.message?.content || 'I am listening—how can I assist you further?';
    } catch (error) {
      this.logger.error('Error calling local Ollama AI:', error);

      // Fallback: If Ollama server is unreachable, return vector search results
      if (searchResult.matches.length > 0) {
        const top = searchResult.matches[0];
        return `Hello! Based on your description, your device might be experiencing **${top.issueTitle || 'a technical issue'}** (${top.description}). Would you like to schedule an appointment for a technician to inspect it?`;
      }

      return 'Hello! The automated AI diagnostic system is currently unavailable. You can click the **Schedule a Repair** button to request direct assistance from a technician.';
    }
  }
}