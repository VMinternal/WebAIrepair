import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class AiService implements OnModuleInit {
  private readonly logger = new Logger(AiService.name);
  private pipeline: any;

  // Inject DataSource để thực thi SQL với pgvector
  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    this.logger.log('⏳ Loading the AI Local model (multilingual-e5-base)...');
    
    // Dynamic import to avoid conflicts between NestJS's ESM and CommonJS.
    const { pipeline } = await import('@xenova/transformers');
    
    // Download the model from Hugging Face to your computer and run it completely locally.
    this.pipeline = await pipeline('feature-extraction', 'Xenova/multilingual-e5-base');
    
    this.logger.log('✅ The AI model has finished loading and is ready to run completely locally!');
  }

  // Function to convert text into a vector array of numbers (768 dimensions)
  async generateEmbedding(text: string, isQuery: boolean = false): Promise<number[]> {
    // Add the prefix query: or passage: in the E5 model.
    const prefix = isQuery ? 'query: ' : 'passage: ';
    const formattedText = `${prefix}${text}`;

    const output = await this.pipeline(formattedText, {
      pooling: 'mean',
      normalize: true,
    });

    return Array.from(output.data);
  }

  
    //Retrieve Vector DB and Model status statistics.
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

  
   // Synchronize symptoms for which vectors have not yet been created.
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
      message: `Successfully synchronized ${processed} symptom.`,
      processed,
    };
  }

  //Re-index the entire Vectors table from scratch using the Symptoms table.
  async reindexAll() {
  await this.dataSource.query(`TRUNCATE TABLE vectors`);

  // Retrieve data directly from the 'symptoms' table.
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
    message: `Fully re-indexed. ${processed} symptom vector(s).`,
    processed,
  };
}
  
    //Diagnostic test using Cosine Similarity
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
}