import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

export interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

@Injectable()
export class AiService implements OnModuleInit {
  private readonly logger = new Logger(AiService.name);
  private pipeline: any;
  private readonly ollamaEndpoint = 'http://localhost:11434/api/chat';

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    this.logger.log('Loading local AI Embedding model (multilingual-e5-base)...');

    try {
      const { pipeline } = await import('@xenova/transformers');
      this.pipeline = await pipeline('feature-extraction', 'Xenova/multilingual-e5-base');
      this.logger.log('AI embedding model loaded successfully and ready locally.');
    } catch (error) {
      this.logger.error('Failed to initialize local embedding model:', error);
    }
  }

  // Convert text into a 768-dimensional vector array with readiness validation
  async generateEmbedding(text: string, isQuery: boolean = false): Promise<number[]> {
    if (!this.pipeline) {
      throw new Error('Embedding pipeline is not initialized yet.');
    }

    const prefix = isQuery ? 'query: ' : 'passage: ';
    const formattedText = `${prefix}${text.trim()}`;

    const output = await this.pipeline(formattedText, {
      pooling: 'mean',
      normalize: true,
    });

    return Array.from(output.data);
  }

  // Retrieve Vector DB statistics and model status
  async getStatus() {
    const totalSymptomsRes = await this.dataSource.query(
      `SELECT COUNT(*)::int AS count FROM symptoms`,
    );
    const indexedVectorsRes = await this.dataSource.query(
      `SELECT COUNT(*)::int AS count FROM vectors`,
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
      if (!symptom.content || symptom.content.trim() === '') continue;

      const vector = await this.generateEmbedding(symptom.content, false);
      const vectorString = `[${vector.join(',')}]`;

      await this.dataSource.query(
        `INSERT INTO vectors (id, symptom_id, embedding) VALUES (gen_random_uuid(), $1, $2::vector)`,
        [symptom.id, vectorString],
      );
      processed++;
    }

    return {
      message: `Successfully synchronized ${processed} symptom(s).`,
      processed,
    };
  }

  // Safe atomic re-index wrapped in a transaction so existing vectors are never lost on failure
  async reindexAll() {
    const symptoms = await this.dataSource.query(`SELECT id, content FROM symptoms`);

    const preparedVectors: { symptomId: string; vectorString: string }[] = [];
    for (const symptom of symptoms) {
      const textToEmbed = symptom.content;
      if (!textToEmbed || textToEmbed.trim() === '') continue;

      const vector = await this.generateEmbedding(textToEmbed, false);
      preparedVectors.push({
        symptomId: symptom.id,
        vectorString: `[${vector.join(',')}]`,
      });
    }

    await this.dataSource.transaction(async (manager) => {
      await manager.query(`DELETE FROM vectors`);

      for (const item of preparedVectors) {
        await manager.query(
          `INSERT INTO vectors (id, symptom_id, embedding) VALUES (gen_random_uuid(), $1, $2::vector)`,
          [item.symptomId, item.vectorString],
        );
      }
    });

    return {
      message: `Safely re-indexed ${preparedVectors.length} symptom vector(s) within an atomic transaction.`,
      processed: preparedVectors.length,
    };
  }

  // Lookup verified parts & supported devices directly from catalog
  private async lookupCatalogPricing(queryText: string): Promise<string> {
    try {
      const lower = queryText.toLowerCase();
      const keywordFilters: string[] = [];
      if (/\b(battery|pin)\b/i.test(lower)) keywordFilters.push('battery');
      if (/\b(screen|display|oled|lcd)\b/i.test(lower))
        keywordFilters.push('screen', 'display', 'oled', 'lcd');
      if (/\b(charging|port|usb)\b/i.test(lower))
        keywordFilters.push('charging', 'port', 'usb');
      if (/\b(hinge)\b/i.test(lower)) keywordFilters.push('hinge');
      if (/\b(glass|back)\b/i.test(lower)) keywordFilters.push('glass', 'back');
      if (/\b(camera)\b/i.test(lower)) keywordFilters.push('camera');
      if (/\b(speaker|mic)\b/i.test(lower)) keywordFilters.push('speaker', 'mic');

      const brandFilter = /\biphone\b/i.test(lower)
        ? 'apple'
        : /\b(samsung|galaxy)\b/i.test(lower)
          ? 'samsung'
          : /\boppo\b/i.test(lower)
            ? 'oppo'
            : /\b(xiaomi|redmi)\b/i.test(lower)
              ? 'xiaomi'
              : '';

      const rows = await this.dataSource.query(
        `
        SELECT 
          p.name AS part_name,
          p.price AS price,
          p.warranty_period AS warranty,
          COALESCE(
            (
              SELECT string_agg(DISTINCT TRIM(CONCAT(d.brand, ' ', d.model)), ', ')
              FROM issues i
              INNER JOIN issue_parts ip ON ip.issue_id = i.id
              INNER JOIN devices d ON d.id = i.device_id
              WHERE ip.part_id = p.id
            ),
            ''
          ) AS supported_devices
        FROM parts p
        WHERE p.price IS NOT NULL AND p.price > 0
        ORDER BY p.name ASC
        LIMIT 25
        `,
      );

      if (!rows || rows.length === 0) return '';

      let targetRows = rows.filter(
        (r: any) => r.supported_devices && r.supported_devices.trim().length > 0,
      );

      if (keywordFilters.length > 0) {
        const byPart = targetRows.filter((r: any) =>
          keywordFilters.some((kw) => (r.part_name || '').toLowerCase().includes(kw)),
        );
        if (byPart.length > 0) targetRows = byPart;
      }

      if (brandFilter) {
        const byBrand = targetRows.filter((r: any) =>
          (r.supported_devices || '').toLowerCase().includes(brandFilter),
        );
        if (byBrand.length > 0) targetRows = byBrand;
      }

      return targetRows
        .map(
          (r: any) =>
            `- Part: ${r.part_name} | Supported Devices: ${r.supported_devices} | Exact Price: ${Number(r.price).toLocaleString('en-US')} VND (Warranty: ${r.warranty || 'N/A'})`,
        )
        .join('\n');
    } catch (error) {
      this.logger.warn('Catalog pricing lookup skipped due to schema/query error:', error);
      return '';
    }
  }

  // Diagnostic search with word-boundary device matching, variant verification, and strict part isolation
  async testSearch(queryText: string, topK: number = 3, minSimilarity: number = 0.76) {
    const normalizedMinSimilarity = minSimilarity > 1 ? minSimilarity / 100 : minSimilarity;

    try {
      const queryVector = await this.generateEmbedding(queryText, true);
      const vectorString = `[${queryVector.join(',')}]`;

      const results = await this.dataSource.query(
        `
        SELECT 
          s.id AS symptom_id, 
          s.content AS symptom_description,
          s.issue_id AS issue_id,
          i.title AS issue_title,
          i.causes AS issue_causes,
          i.solutions AS issue_solutions,
          d.model AS raw_model,
          TRIM(CONCAT(d.brand, ' ', d.model)) AS device_name,
          1 - (v.embedding <=> $1::vector) AS similarity,
          CASE 
            WHEN d.model IS NOT NULL 
              AND $4 ~* ('\\m' || regexp_replace(d.model, '([.*+?^$(){}|\\[\\]\\\\])', '\\\\\\1', 'g') || '\\M')
            THEN LENGTH(d.model)
            ELSE 0 
          END AS device_match_score,
          COALESCE(
            (
              SELECT json_agg(DISTINCT jsonb_build_object(
                'partName', p.name,
                'price', p.price,
                'warranty', p.warranty_period
              ))
              FROM parts p
              INNER JOIN issue_parts ip ON ip.part_id = p.id
              WHERE ip.issue_id = i.id
            ),
            '[]'
          ) AS related_parts
        FROM symptoms s
        INNER JOIN vectors v ON v.symptom_id = s.id
        LEFT JOIN issues i ON i.id = s.issue_id
        LEFT JOIN devices d ON d.id = i.device_id
        WHERE 1 - (v.embedding <=> $1::vector) >= $2
        ORDER BY device_match_score DESC, similarity DESC
        LIMIT $3
        `,
        [vectorString, normalizedMinSimilarity, topK, queryText],
      );

      // Find the longest matched model length in this result set
      const maxMatchedModelLength = results.reduce(
        (max: number, r: any) => Math.max(max, Number(r.device_match_score) || 0),
        0,
      );

      // Check if user query includes variant suffixes (Pro, Max, Plus, Mini, Ultra, FE, Lite)
      const queryHasVariantSuffix = /\b(pro\s*max|pro|plus|mini|ultra|fe|lite)\b/i.test(
        queryText,
      );

      return {
        queryText,
        resultCount: results.length,
        matches: results.map((r: any) => {
          const score = Number(r.device_match_score) || 0;
          const modelStr = (r.raw_model || '').toLowerCase();
          const modelHasVariantSuffix = /\b(pro\s*max|pro|plus|mini|ultra|fe|lite)\b/i.test(
            modelStr,
          );

          // Exact match requires:
          // 1. Longest model match in query (so "iPhone 13 Pro Max" does not fall back to "iPhone 13")
          // 2. If user asked for a Pro/Max/Plus/Ultra variant, the DB model must also have a variant suffix
          const isExactDeviceMatch =
            score > 0 &&
            score === maxMatchedModelLength &&
            (!queryHasVariantSuffix || modelHasVariantSuffix);

          // Strictly strip parts/prices from any record that is NOT an exact device match
          const validatedParts = isExactDeviceMatch ? r.related_parts || [] : [];

          return {
            symptomId: r.symptom_id,
            description: r.symptom_description,
            issueId: r.issue_id,
            issueTitle: r.issue_title,
            deviceName: r.device_name,
            rawModel: r.raw_model,
            isExactDeviceMatch,
            causes: r.issue_causes,
            solutions: r.issue_solutions,
            relatedParts: validatedParts,
            similarity: parseFloat((r.similarity * 100).toFixed(2)),
          };
        }),
      };
    } catch (error) {
      this.logger.error('Database or embedding error during testSearch:', error);
      return {
        queryText,
        resultCount: 0,
        matches: [],
        error: 'SEARCH_UNAVAILABLE',
      };
    }
  }

  // Generate context-aware diagnostic replies with domain scope, conversation history & strict guardrails
  async generateDiagnosticReply(
    userMessage: string,
    history: ChatHistoryItem[] = [],
  ): Promise<string> {
    const cleanMessage = (userMessage || '').trim();
    if (!cleanMessage) {
      return 'Please describe your smartphone issue or share your phone model so WebAI Repair can assist you.';
    }

    // Detect non-ASCII Latin diacritics using pure ASCII Unicode range
    const hasDiacritics = /[\u00C0-\u1EF9]/.test(cleanMessage);
    const targetLanguage = hasDiacritics ? 'Vietnamese' : 'English';

    // Sanitize recent conversation history (keep last 6 turns to maintain low latency)
    const recentHistory = history
      .filter(
        (item) =>
          item &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.content === 'string' &&
          item.content.trim().length > 0,
      )
      .slice(-6);

    // Detect general catalog questions (mentions a brand/category without a specific model number)
    const hasBrandOrCategory =
      /\b(iphone|samsung|galaxy|pixel|xiaomi|redmi|oppo|vivo|realme|phone|model|models|device|devices)\b/i.test(
        cleanMessage,
      );
    const hasSpecificModelNumber =
      /\b(iphone|galaxy|pixel|xiaomi|redmi|oppo|vivo|realme)\s+[a-z0-9]+/i.test(
        cleanMessage,
      );
    const isGeneralCatalogQuestion = hasBrandOrCategory && !hasSpecificModelNumber;

    // Detect safety-critical battery/electrical hazards (English keywords + Unicode escape sequences)
    const isSafetyHazard =
      /\b(swollen|swell|bulging|smoke|spark|burning|overheat|overheating|explode|explosion)\b/i.test(
        cleanMessage,
      ) ||
      /ph\u1ed3ng|b\u1ed1c kh\u00f3i|ch\u00e1y|n\u1ed5|n\u00f3ng ran/i.test(cleanMessage);

    // Clear history when user asks a fresh general catalog list query so previous device models do not bleed in
    const activeHistory = isGeneralCatalogQuestion ? [] : recentHistory;

    const priorUserMessages =
      !hasBrandOrCategory && !isGeneralCatalogQuestion
        ? activeHistory
            .filter((item) => item.role === 'user')
            .slice(-2)
            .map((item) => item.content.trim())
        : [];

    // Strict domain scope guardrail: evaluate BEFORE vector search so semantic embeddings cannot bypass domain lock
    const repairDomainEnglishPattern =
      /\b(phone|smartphone|mobile|iphone|ipad|samsung|galaxy|pixel|xiaomi|redmi|oppo|vivo|realme|oneplus|huawei|sony|nokia|asus|rog|battery|pin|screen|display|oled|lcd|charging|charger|port|usb|camera|lens|speaker|earpiece|audio|sound|muffled|crackling|mic|microphone|button|power|volume|water|liquid|drop|crack|cracked|broken|glass|hinge|motherboard|ic|wifi|bluetooth|signal|sim|software|update|reset|backup|data|repair|fix|replace|replacement|part|parts|price|cost|quote|warranty|appointment|book|schedule|track|status|diagnostic|issue|problem|symptom|error|overheat|swollen|smoke|spark|webai)\b/i;

    const repairDomainUnicodePattern =
      /\u0111i\u1ec7n tho\u1ea1i|m\u00e1y|m\u00e0n h\u00ecnh|s\u1ea1c|c\u00e1p|loa|n\u00fat|ngu\u1ed3n|v\u00e0o n\u01b0\u1edbc|r\u01a1i|v\u1ee1|n\u1ee9t|k\u00ednh|b\u1ea3n l\u1ec1|s\u00f3ng|ph\u1ea7n m\u1ec1m|d\u1eef li\u1ec7u|s\u1eeda|thay|linh ki\u1ec7n|gi\u00e1|bao nhi\u00eau|b\u1ea3o h\u00e0nh|\u0111\u1eb7t l\u1ecbch|ki\u1ec3m tra|l\u1ed7i|h\u1ecfng|h\u01b0|chai|ph\u1ed3ng|n\u00f3ng|li\u1ec7t|lo\u1ea1n|s\u1ecdc|\u0111\u1ed1m|t\u1eaft ngu\u1ed3n|kh\u1edfi \u0111\u1ed9ng|t\u01b0 v\u1ea5n/i;

    const isGreetingOnly =
      /^(hi|hello|hey|good morning|good afternoon|good evening|alo|\u0078\u0069\u006e ch\u00e0o|ch\u00e0o|ch\u00e0o b\u1ea1n)[!?. ]*$/i.test(
        cleanMessage,
      );

    const hasDomainInCurrentMessage =
      isGreetingOnly ||
      isSafetyHazard ||
      isGeneralCatalogQuestion ||
      repairDomainEnglishPattern.test(cleanMessage) ||
      repairDomainUnicodePattern.test(cleanMessage);

    const isShortContextualFollowUp =
      priorUserMessages.length > 0 &&
      cleanMessage.split(/\s+/).length <= 8 &&
      (repairDomainEnglishPattern.test(priorUserMessages.join(' ')) ||
        repairDomainUnicodePattern.test(priorUserMessages.join(' ')));

    if (!hasDomainInCurrentMessage && !isShortContextualFollowUp) {
      this.logger.warn(`Blocked off-topic query outside WebAI Repair domain: "${cleanMessage}"`);
      return 'Sorry, I am the dedicated AI Smartphone Diagnostic & Repair Assistant for **WebAI Repair**, so I can only assist with mobile device issues, spare parts, repair quotes, and service appointments. Please share your phone model or hardware issue if you need technical help!';
    }

    const contextualSearchQuery =
      priorUserMessages.length > 0
        ? `${priorUserMessages.join(' ')} ${cleanMessage}`
        : cleanMessage;

    const searchResult = await this.testSearch(contextualSearchQuery, 3, 0.76);
    const catalogPricingContext = isGeneralCatalogQuestion
      ? await this.lookupCatalogPricing(cleanMessage)
      : '';

    const hasMatches = searchResult.matches && searchResult.matches.length > 0;

    // Verified price is TRUE only if an exact device match exists in RAG OR user asked a general catalog list query
    const hasVerifiedRagPrice =
      hasMatches &&
      searchResult.matches.some(
        (m: any) =>
          m.isExactDeviceMatch === true &&
          Array.isArray(m.relatedParts) &&
          m.relatedParts.some(
            (p: any) =>
              p.price !== null &&
              p.price !== undefined &&
              !isNaN(Number(p.price)) &&
              Number(p.price) > 0,
          ),
      );
    const hasVerifiedPrice =
      hasVerifiedRagPrice || (isGeneralCatalogQuestion && catalogPricingContext.length > 0);

    const context = hasMatches
      ? searchResult.matches
          .map((m: any, index: number) => {
            const partsInfo =
              m.relatedParts && m.relatedParts.length > 0
                ? m.relatedParts
                    .map((p: any) => {
                      const hasValidPrice =
                        p.price !== null &&
                        p.price !== undefined &&
                        !isNaN(Number(p.price)) &&
                        Number(p.price) > 0;

                      const priceText = hasValidPrice
                        ? `Exact Price: ${Number(p.price).toLocaleString('en-US')} VND`
                        : 'PRICE_DATA_MISSING';

                      const warrantyText = p.warranty ? `, Warranty: ${p.warranty}` : '';
                      return `${p.partName} (${priceText}${warrantyText})`;
                    })
                    .join('; ')
                : 'PRICE_DATA_MISSING';

            return `${index + 1}. Target Device: ${m.deviceName || 'Unspecified'} (Exact Match: ${m.isExactDeviceMatch ? 'YES' : 'NO'}) | Issue: ${m.issueTitle || 'Undetermined'} | Symptom: ${m.description} | Causes: ${m.causes || 'N/A'} | Solutions: ${m.solutions || 'N/A'} | Parts & Pricing: ${partsInfo}`;
          })
          .join('\n')
      : 'NO_MATCHING_DATA_FOUND';

    const systemPrompt = `You are WebAI Repair's professional AI Smartphone Diagnostic and Customer Service Assistant.

[SYSTEM DIAGNOSTIC DATA]:
${context}

[VERIFIED CATALOG PRICING]:
${catalogPricingContext || 'NONE'}

PRIORITY ORDER: 1. Domain Scope -> 2. Customer Safety -> 3. Technical Accuracy -> 4. Direct Answer -> 5. Pricing Transparency -> 6. Appointment Conversion.

MANDATORY RULES:
0. STRICT DOMAIN SCOPE (CRITICAL): You are ONLY permitted to discuss smartphone/mobile hardware & software diagnostics, spare parts, repair pricing, warranty, device data safety, and booking/tracking appointments at **WebAI Repair**. If the user asks about ANY off-topic subject (politics, world news, weather, general trivia, coding, math, etc.) or asks whether you can answer non-repair questions, politely refuse in 1-2 sentences and redirect them to smartphone repair assistance at **WebAI Repair**.
1. LANGUAGE: Respond 100% in **${targetLanguage}** (match the user's latest message language). Strictly FORBIDDEN to output any Chinese characters or mix languages.
2. CONVERSATION MEMORY: Check earlier messages for the user's phone model ONLY if the user is asking a follow-up about that same device. If the user asks a general catalog question (e.g., which models have listed pricing), ignore earlier device models and answer directly from [VERIFIED CATALOG PRICING].
3. DIAGNOSTIC ACCURACY: Provide preliminary diagnosis (1-3 plausible causes) based on relevant [SYSTEM DIAGNOSTIC DATA]. Note that physical inspection at **WebAI Repair** is needed to confirm.
4. SAFETY FIRST (CRITICAL): If the user reports swollen battery, smoke, sparks, burning smell, extreme overheating, or liquid damage with electrical issues:
   - Immediately warn about fire/explosion safety risks, advise stopping usage immediately, and unplugging the charger if safe.
   - NEVER advise charging, restarting, pressing, puncturing, or opening the device. Recommend urgent inspection at **WebAI Repair**.
5. DEVICE & PRICING TRANSPARENCY:
   - If [VERIFIED CATALOG PRICING] is provided, list ONLY the exact supported models and VND prices shown there.
   - Quote a part name and exact VND price ONLY when "Target Device" matches the user's phone model (Exact Match: YES) AND a valid "Exact Price" is listed.
   - If the user's phone model is NOT matched (Exact Match: NO or NO_MATCHING_DATA_FOUND): NEVER guess or invent any price, labor fee, or warranty. State clearly that exact pricing is not listed online yet and technicians at **WebAI Repair** will inspect the device to confirm the quote.
6. CUSTOMER SERVICE & BOOKING: Answer the user's actual question first naturally and empathetically. Always refer to the shop as **WebAI Repair**.
7. RESPONSE FORMAT: Keep replies concise (3-6 short sentences or brief bullet points) with **bold** key terms.`;

    const ollamaMessages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
      { role: 'system', content: systemPrompt },
      ...activeHistory.map((item) => ({
        role: item.role,
        content: item.content.trim(),
      })),
      {
        role: 'user',
        content: `[Reply 100% in ${targetLanguage} only, zero Chinese characters]: ${cleanMessage}`,
      },
    ];

    try {
      const response = await fetch(this.ollamaEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'qwen2.5',
          stream: false,
          options: {
            temperature: 0.15,
            num_predict: 400,
          },
          messages: ollamaMessages,
        }),
      });

      if (!response.ok) {
        throw new Error(`Ollama Server Error: ${response.statusText}`);
      }

      const data = await response.json();
      let replyText: string =
        data.message?.content ||
        'Please share your phone model and issue details so WebAI Repair can assist you!';

      // Guardrail 1: If Qwen 2.5 leaks any CJK characters, replace cleanly instead of leaving a truncated sentence
      if (/[\u4E00-\u9FFF]/.test(replyText)) {
        this.logger.warn(`Detected leaked CJK characters in AI output for query: "${cleanMessage}"`);

        if (isSafetyHazard) {
          return 'Safety Warning: A **swollen or overheating battery** poses a serious fire hazard. Please **stop using the device immediately**, unplug the charger if safe (never charge or puncture the battery), and bring it to **WebAI Repair** for an urgent inspection.';
        }

        replyText = replyText
          .replace(/[\u4E00-\u9FFF\u3000-\u303F\uFF00-\uFFEF]+.*$/s, '')
          .trim();

        if (replyText.length < 25) {
          return 'Please schedule a direct inspection at **WebAI Repair** so our technicians can check your device and provide accurate assistance.';
        }
      }

      // Guardrail 2: Block any hallucinated currency amount if no verified price exists for the queried device
      const containsHallucinatedPrice =
        /\b\d{1,3}([.,]\d{3})+\s*(vnd|dong|usd|\$)?\b/i.test(replyText) ||
        /\b\d+\s*(k|vnd|dong|usd)\b/i.test(replyText) ||
        /\$\s*\d+/i.test(replyText);

      if (!hasVerifiedPrice && containsHallucinatedPrice) {
        this.logger.warn(
          `Blocked hallucinated price in AI output for query: "${cleanMessage}"`,
        );

        return 'Exact replacement part pricing for this specific model is not listed in our online catalog yet. Our technicians at **WebAI Repair** need to inspect your device and confirm part availability before providing an accurate quote. Please feel free to book a diagnostic appointment at **WebAI Repair**!';
      }

      return replyText;
    } catch (error) {
      this.logger.error('Error calling local Ollama AI:', error);

      if (isSafetyHazard) {
        return 'Safety Warning: A **swollen or overheating battery** poses a fire hazard. Please **stop using the device immediately**, unplug the charger if safe, and bring it to **WebAI Repair** for an urgent inspection.';
      }

      const exactMatch = searchResult.matches?.find((m: any) => m.isExactDeviceMatch === true);
      if (exactMatch) {
        return `The AI assistant is temporarily busy, but based on technical records for **${exactMatch.deviceName}**, your device may be experiencing **${exactMatch.issueTitle}**. Please schedule an appointment at **WebAI Repair** for a direct inspection.`;
      }

      return 'The automated AI diagnostic system is currently unavailable. Please schedule a repair appointment at **WebAI Repair** to receive direct assistance from our technicians.';
    }
  }
}
