import { Injectable, NotFoundException } from '@nestjs/common';
import { Repository, In } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { CreateIssueDto } from './dto/create-issue.dto';
import { UpdateIssueDto } from './dto/update-issue.dto';
import { Issue } from './entities/issue.entity';
import { Part } from '../parts/entities/part.entity'; 
import { AiService } from '../ai/ai.service';
import { Symptom } from '../symptoms/entities/symptom.entity';

@Injectable()
export class IssuesService {
  constructor(
    @InjectRepository(Issue)
    private readonly issuesRepository: Repository<Issue>,

    @InjectRepository(Symptom) 
    private readonly symptomRepository: Repository<Symptom>,

    @InjectRepository(Part)
    private readonly partRepository: Repository<Part>,
    private readonly aiService: AiService,
  ) {}

  /**
   * Create a new problem (Automatically generate AI Vector + link replacement parts)
   */
  async create(createIssueDto: CreateIssueDto, userId?: string): Promise<Issue> {
    const { partIds, symptoms, ...issueData } = createIssueDto;

    // Add symptoms to textToEmbed so AI can diagnose accurately
    const textToEmbed = `${issueData.title} ${issueData.description || ''} ${symptoms || ''}`.trim();
    const vector = await this.aiService.generateEmbedding(textToEmbed, true);

    // Create a basic Issue instance
    const newIssue = this.issuesRepository.create({
      ...issueData,
      embedding: vector,
      createdBy: userId,
    });

    // SYMPTOM PROCESSING: Split the string and create a Symptom entity.
    if (symptoms && symptoms.trim().length > 0) {
      const symptomList = symptoms
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      newIssue.symptoms = symptomList.map((content) =>
        this.symptomRepository.create({ content }),
      );
    }

    // Assign the Parts list
    if (partIds && partIds.length > 0) {
      const parts = await this.partRepository.findBy({ id: In(partIds) });
      newIssue.parts = parts;
    }

    // Save to the database
    return await this.issuesRepository.save(newIssue);
  }

  /**
   * Get a list of incidents (Supports pagination + Filter by device ID)
   */
  async findAll(deviceId?: string, page: number = 1, limit: number = 10) {
    const skip = (page - 1) * limit;

    const query = this.issuesRepository
      .createQueryBuilder('issue')
      .leftJoinAndSelect('issue.device', 'device')
      .leftJoinAndSelect('issue.parts', 'parts')
      .leftJoinAndSelect('issue.symptoms', 'symptoms') 
      .orderBy('issue.createdAt', 'DESC');

    if (deviceId) {
      query.where('issue.deviceId = :deviceId', { deviceId });
    }

    const [data, total] = await query
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return {
      data,
      meta: {
        totalItems: total,
        itemCount: data.length,
        itemsPerPage: limit,
        totalPages: Math.ceil(total / limit),
        currentPage: page,
      },
    };
  }

  /**
   * View details of an incident by ID
   */
  async findOne(id: string): Promise<Issue> {
    const issue = await this.issuesRepository.findOne({
      where: { id },
      relations: ['device', 'parts', 'symptoms'],
    });

    if (!issue) {
      throw new NotFoundException(`No issues found with ID: ${id}`);
    }

    return issue;
  }

  async syncAllEmbeddings() {
  // Retrieve all incidents that do not yet have an embedding.
  const issues = await this.issuesRepository.find();
  let updatedCount = 0;

  for (const issue of issues) {
    // Combine the title and description so the AI ​​can generate a context-rich vector.
    const textToEmbed = `${issue.title}. ${issue.description || ''}`;
    
    // Call the AI ​​service to generate vectors.
    const vector = await this.aiService.generateEmbedding(textToEmbed, true);
    const vectorString = `[${vector.join(',')}]`;

    // Update the embedding column directly in the database.
    await this.issuesRepository.query(
      `UPDATE issues SET embedding = $1::vector WHERE id = $2`,
      [vectorString, issue.id],
    );

    updatedCount++;
  }

  return { message: `Successfully updated ${updatedCount} issue embeddings.` };
}

  /**
   * Intelligent search using AI (Vector Search + Cosine similarity)
   */
  async searchAi(queryText: string, threshold = 0.6, limit = 5) {
    if (!queryText || queryText.trim() === '') {
      return [];
    }

    // Convert the search query into a vector string.
    const vector = await this.aiService.generateEmbedding(queryText, true);
    const vectorString = `[${vector.join(',')}]`;

 // Run a raw query to retrieve the ID and similarityScore
  const rawScores: { id: string; similarity_score: number }[] =
    await this.issuesRepository.query(
      `
      SELECT 
        id, 
        ROUND(((1 - (embedding <=> $1::vector)) * 100)::numeric, 1) AS similarity_score
      FROM issues
      WHERE embedding IS NOT NULL
        AND (1 - (embedding <=> $1::vector)) >= $2
      ORDER BY embedding <=> $1::vector ASC
      LIMIT $3
      `,
      [vectorString, threshold, limit],
    );

  if (!rawScores || rawScores.length === 0) {
    return [];
  }

  //Array containing the list of result IDs.
  const ids = rawScores.map((item) => item.id);
  // Map for quick score lookup by ID
  const scoreMap = new Map(
    rawScores.map((item) => [item.id, Number(item.similarity_score)]),
  );

  // Retrieve the full entity, including the 'device' and 'parts' relationships, using TypeORM.
  const entities = await this.issuesRepository.find({
    where: { id: In(ids) },
    relations: ['device', 'parts'],
  });

  // Compile in descending order the scores from AI
  return ids
    .map((id) => {
      const entity = entities.find((e) => e.id === id);
      if (!entity) return null;

      const { embedding, ...issueData } = entity;

      return {
        ...issueData,
        similarityScore: scoreMap.get(id) || 0,
      };
    })
    .filter(Boolean);
  }

  /**
   * Update error information (Automatically recalculate Vector if Title/Description is modified + Parts are updated)
   */
  async update(id: string, updateIssueDto: UpdateIssueDto): Promise<Issue> {
    const issue = await this.findOne(id);
    const { partIds, symptoms, ...issueData } = updateIssueDto;

    // Assign basic information
    Object.assign(issue, issueData);

    // Handle updates to the SYMPTOMS array (One-to-Many relationship table)
    if (symptoms !== undefined) {
      // Delete all existing symptoms of this issue from the database.
      await this.symptomRepository.delete({ issue: { id } });

      if (symptoms && symptoms.trim().length > 0) {
        // Split a string into an array by commas.
        const symptomList = symptoms
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

        // Create new Symptom entities
        issue.symptoms = symptomList.map((content) =>
          this.symptomRepository.create({
            content, 
            issue: { id },
          }),
        );
      } else {
        issue.symptoms = [];
      }
    }

    // 3. Re-generate Vector Embedding nếu Title, Description HOẶC Symptoms thay đổi
    const isSymptomsChanged = symptoms !== undefined;
    if (
      (issueData.title && issueData.title !== issue.title) ||
      (issueData.description !== undefined && issueData.description !== issue.description) ||
      isSymptomsChanged
    ) {
      const updatedTitle = issueData.title ?? issue.title;
      const updatedDesc = issueData.description ?? issue.description;
      const updatedSymptoms = symptoms ?? (issue.symptoms?.map(s => s.content).join(', ') || '');

      // Integrating symptoms into a vector enables more accurate AI diagnosis.
      const textToEmbed = `${updatedTitle} ${updatedDesc || ''} ${updatedSymptoms}`.trim();

      const vector = await this.aiService.generateEmbedding(textToEmbed, true);
      issue.embedding = `[${vector.join(',')}]` as any;
    }

    // Update the PARTS array
    if (partIds !== undefined) {
      if (partIds.length > 0) {
        issue.parts = await this.partRepository.findBy({ id: In(partIds) });
      } else {
        issue.parts = [];
      }
    }

    // Save data
    return await this.issuesRepository.save(issue);
  }

  /**
   * Delete issues by ID
   */
  async remove(id: string): Promise<{ message: string }> {
    const issue = await this.findOne(id);
    await this.issuesRepository.softDelete(id);
    return { message: 'The issue has been successfully resolved.' };
  }
}