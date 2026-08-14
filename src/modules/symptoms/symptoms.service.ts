import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { CreateSymptomDto } from './dto/create-symptom.dto';
import { UpdateSymptomDto } from './dto/update-symptom.dto';
import { SearchSymptomDto } from './dto/search-symptom.dto';
import { Symptom } from './entities/symptom.entity';
import { AiService } from '../ai/ai.service';
import { Vector } from './entities/vector.entity';
import { Issue } from '../issues/entities/issue.entity';

@Injectable()
export class SymptomsService {
  constructor(
    @InjectRepository(Symptom)
    private readonly symptomRepository: Repository<Symptom>,
    @InjectRepository(Vector)
    private readonly vectorRepository: Repository<Vector>,

    private readonly aiService: AiService,
    private readonly dataSource: DataSource,
  ){}

  async createAdvancedSymptom(dto: CreateSymptomDto) {
  if (!dto.deviceId) {
    throw new BadRequestException('The deviceId is required and cannot be left blank!');
  }

  // Create the vector first
  const EXPECTED_DIMENSION = 768;
  const embeddingVector = await this.aiService.generateEmbedding(`passage: ${dto.name}`);

  if (!embeddingVector || !Array.isArray(embeddingVector) || embeddingVector.length !== EXPECTED_DIMENSION) {
    throw new InternalServerErrorException(
      `AI model vector mismatch or generation failed. Expected ${EXPECTED_DIMENSION} dimensions.`
    );
  }

  const vectorString = `[${embeddingVector.join(',')}]`;

  // STARTING THE TRANSACTION DATABASE
  const queryRunner = this.dataSource.createQueryRunner();
  await queryRunner.connect();
  await queryRunner.startTransaction();

  try {
    const matchedIssue = await queryRunner.manager.findOne(Issue, { 
      where: { device: { id: dto.issueId } } 
    });

    if (!matchedIssue) {
      throw new NotFoundException(`No issues found associated with device ID: ${dto.deviceId}`);
    }

    // Symptom Duplication Check
    const isDuplicate = await queryRunner.manager.findOne(Symptom, {
      where: {
        content: dto.name,
        issue: { id: matchedIssue.id }
      }
    });

    if (isDuplicate) {
      throw new ConflictException('This symptom already exists for this device issue.');
    }

    // STATION 1: Record Symptom
    const newSymptom = queryRunner.manager.create(Symptom, {
      content: dto.name,
      issue: { id: matchedIssue.id } as any, 
    });
    const savedSymptom = await queryRunner.manager.save(Symptom, newSymptom);

    // STATION 2: Saving a Vector using a Raw Query to enforce the correct ::vector type casting.
    await queryRunner.query(
      `INSERT INTO vectors (id, symptom_id, embedding) VALUES (gen_random_uuid(), $1, $2::vector)`,
      [savedSymptom.id, vectorString]
    );

    // TRANSACTION CONFIRMATION
    await queryRunner.commitTransaction();

    return {
      message: 'Successful symptom generation and AI-assisted vectorization!',
      data: savedSymptom,
    };

  } catch (error) {
    await queryRunner.rollbackTransaction();
    console.error('❌ Transaction error in SymptomsService:', error);

    if (error instanceof HttpException) {
      throw error;
    }

    throw new InternalServerErrorException(
      error instanceof Error ? error.message : 'An error occurred during symptom generation.'
    );
  } finally {
    await queryRunner.release();
  } 
}

  async searchSimilar(dto: SearchSymptomDto) {
  // Fix variable declaration errors and catch AI service errors.
  let searchVector: number[];
  
  try {
    // AI converts search queries into vectors.
    searchVector = await this.aiService.generateEmbedding(`query: ${dto.query}`); 
  } catch (aiError) {
    console.error('❌ AI Embedding Service Failure:', aiError);
    throw new InternalServerErrorException('The AI service is unavailable or failed to vectorize the search query.');
  }

  // Blocking Dimension Mismatch Errors
  const EXPECTED_DIMENSION = 768; 
  if (!searchVector || !Array.isArray(searchVector) || searchVector.length !== EXPECTED_DIMENSION) {
    throw new InternalServerErrorException(
      `Dimension mismatch: AI returned ${searchVector?.length || 0} dimensions, but DB requires ${EXPECTED_DIMENSION}.`
    );
  }

  // Convert the array of real numbers to a string so that PostgreSQL can understand the vector structure.
  const vectorString = `[${searchVector.join(',')}]`;

  //  Scan the database with threshold filters.
  let dbResults: any[];
  const SIMILARITY_THRESHOLD = dto.threshold ?? 0.86; 
  const limitResults = dto.topK ?? 5;
  // Initialize dynamic parameter arrays
  const queryParams: any[] = [vectorString, SIMILARITY_THRESHOLD];
  // Initialize additional conditional statement strings
  let deviceJoinClause = '';
  let filterConditions = '';

  if (dto.deviceId) {
    // Connect to the devices table (because the issues table is directly linked to devices).
    deviceJoinClause = `INNER JOIN devices d ON i.device_id = d.id`;
    
    // Push deviceId into the parameter array, its position will correspond to the symbol $3, $4...
    queryParams.push(dto.deviceId);
    filterConditions += ` AND d.id = $${queryParams.length}`;
  }try {
    // The calculation 1 - (distance) will convert to a similarity score of % (the closer to 1, the more identical).
    dbResults = await this.dataSource.query(
    `
      SELECT 
        s.id AS "symptomId", 
        s.content AS "symptomContent", 
        i.id AS "issueId",
        1 - (v.embedding <=> $1::vector) AS "similarityScore"  
      FROM vectors v
      INNER JOIN symptoms s ON v.symptom_id = s.id
      INNER JOIN issues i ON s.issue_id = i.id
      ${deviceJoinClause} 
      WHERE 1 - (v.embedding <=> $1::vector) >= $2      
      ${filterConditions} 
      ORDER BY v.embedding <=> $1::vector ASC
      LIMIT ${limitResults}
    `, queryParams
    );
    if (dbResults && dbResults.length > 0) {
      // Separate all issue IDs to prepare for a one-time event scan.
      const issueIds = dbResults.map(item => item.issueId);

      // Run the SQL statement to extract all components belonging to these issueIds.
      const partsData = await this.dataSource.query(`
        SELECT 
          ip.issue_id AS "issueId",
          p.id AS "partId",
          p.name AS "partName",
          p.price AS "price",
          p.warranty_period AS "warrantyPeriod"
        FROM issue_parts ip
        INNER JOIN parts p ON ip.part_id = p.id
        INNER JOIN part_devices pd ON p.id = pd.part_id
        WHERE ip.issue_id = ANY($1)
        ${dto.deviceId ? 'AND pd.device_id = $2' : ''}
      `, dto.deviceId ? [issueIds, dto.deviceId] : [issueIds]);

      // Map the list of components to each problem and calculate the total cost.
      dbResults.forEach(issue => {
        // Filter out the components that belong to the current issue.
        const associatedParts = partsData.filter(part => part.issueId === issue.issueId);
        
        // Attach the detailed parts array to the issue object.
        issue.parts = associatedParts.map(p => ({
          id: p.partId,
          name: p.partName,
          price: p.price,
          warrantyPeriod: p.warrantyPeriod
        }));

        // Calculate the total estimated cost for this repair.
        issue.totalEstimatedPrice = associatedParts.reduce((sum, p) => sum + (p.price || 0), 0);
        if (issue.parts.length === 0) {
          issue.partStatusNote = 'Parts for this model are not yet available. Please contact us or visit our store for detailed information.';
        } else {
          issue.partStatusNote = 'Parts are available in store.';
        }
      });
    }

    // Return the final result containing the full AI + Components + Price
    return {
      message: 'Successfully retrieved matching symptoms with associated parts and cost estimation.',
      data: dbResults
    };
  } catch (dbError) {
    console.error('❌ Database Raw Query Failure:', dbError);
    if (dbError instanceof Error && dbError.message.includes('vector symbols must have the same length')) {
      throw new InternalServerErrorException('System configuration error: Query vector dimension mismatch at the database layer.');
    }
    throw new InternalServerErrorException('An error occurred during the database scan.');
  }

  // Process the returned results and rank the level of confidence.
  if (!dbResults || dbResults.length === 0) {
    return {
      message: 'No matching symptoms or issues found for your description.',
      confidence: 'NONE',
      count: 0,
      data: [],
    };
  }

  const highestScore = dbResults[0].similarityScore;
  let confidence = 'LOW';
  if (highestScore >= 0.8) {
    confidence = 'HIGH';
  } else if (highestScore >= 0.6) {
    confidence = 'MEDIUM';
  }

  return {
    message: 'Matching symptoms found successfully!',
    confidence,
    count: dbResults.length,
    data: dbResults,
  };
}

  async getAllSymptoms(): Promise<Symptom[]> {
  return await this.symptomRepository.find({
    relations: ['issue'], 
    });
  }
  
  async create(createSymptomDto: CreateSymptomDto) {
    return this.createAdvancedSymptom(createSymptomDto);
  }

  //Synchronize findAll with getAllSymptoms
 async findAll(): Promise<Symptom[]> {
    return this.getAllSymptoms();
  }

  //Find a symptom by UUID
  async findOne(id: string): Promise<Symptom> {
    const symptom = await this.symptomRepository.findOne({
      where: { id },
      relations: ['issue'],
    });

    if (!symptom) {
      throw new NotFoundException(`Symptom with ID ${id} not found`);
    }

    return symptom;
  }

  //Update symptoms (Automatically updates the vector if content changes)
  async update(id: string, updateSymptomDto: UpdateSymptomDto) {
    const symptom = await this.findOne(id);

    // If the symptom name or content is updated, the embedding vector must be recalculated.
    if (updateSymptomDto.name && updateSymptomDto.name !== symptom.content) {
      symptom.content = updateSymptomDto.name;

      // Create a new vector from AI
      const embeddingVector = await this.aiService.generateEmbedding(`passage: ${updateSymptomDto.name}`);
      const vectorString = `[${embeddingVector.join(',')}]`;

      // Update vectors in the database
      await this.dataSource.query(
        `UPDATE vectors SET embedding = $1::vector WHERE symptom_id = $2`,
        [vectorString, id]
      );
    }

    const updatedSymptom = await this.symptomRepository.save(symptom);

    return {
      message: 'Updated symptom and vector successfully',
      data: updatedSymptom,
    };
  }

  //Eliminate symptoms (completely eradicate the associated vector as well)
  async remove(id: string) {
    const symptom = await this.findOne(id);

    // Delete the corresponding vector from the vectors table first.
    await this.dataSource.query(`DELETE FROM vectors WHERE symptom_id = $1`, [id]);

    // Delete symptom
    await this.symptomRepository.remove(symptom);

    return {
      message: `Successfully removed symptom with ID: ${id}`,
    };
  }
}
