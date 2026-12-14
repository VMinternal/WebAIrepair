import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, Like } from 'typeorm';
import { Part } from './entities/part.entity';
import { Device } from '../devices/entities/device.entity';
import { Issue } from '../issues/entities/issue.entity';
import { CreatePartDto } from './dto/create-part.dto';
import { UpdatePartDto } from './dto/update-part.dto';

// Helper function to generate a URL-friendly slug
function slugify(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0111\u0110]/g, 'd')
    .replace(/([^0-9a-z-\s])/g, '')
    .replace(/(\s+)/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

@Injectable()
export class PartsService {
  constructor(
    @InjectRepository(Part)
    private readonly partRepository: Repository<Part>,
    @InjectRepository(Device)
    private readonly deviceRepository: Repository<Device>,
    @InjectRepository(Issue)
    private readonly issueRepository: Repository<Issue>,
  ) {}

  async create(createPartDto: CreatePartDto) {
    const { deviceIds, issueIds, ...partData } = createPartDto;

    // Automatically generate a slug if the client does not provide one
    if (!partData.slug && partData.name) {
      partData.slug = slugify(partData.name);
    }

    const part = this.partRepository.create(partData);

    // Handle the Device relationship (Part is the Owner side of part_devices)
    if (deviceIds && deviceIds.length > 0) {
      part.devices = await this.deviceRepository.findBy({ id: In(deviceIds) });
    }

    const savedPart = await this.partRepository.save(part);

    // Handle the relationship with Issues (Issue is the Owner side of issue_parts)
    if (issueIds && issueIds.length > 0) {
      const issues = await this.issueRepository.find({
        where: { id: In(issueIds) },
        relations: ['parts'],
      });
      for (const issue of issues) {
        const existingParts = issue.parts || [];
        if (!existingParts.some((p) => p.id === savedPart.id)) {
          issue.parts = [...existingParts, savedPart];
          await this.issueRepository.save(issue);
        }
      }
    }

    return this.findOne(savedPart.id);
  }

  async findAll(search?: string, page: number = 1, limit: number = 10) {
    const skip = (page - 1) * limit;

    const whereCondition = search
      ? [{ name: Like(`%${search}%`) }, { slug: Like(`%${search}%`) }]
      : {};

    const [data, total] = await this.partRepository.findAndCount({
      where: whereCondition,
      relations: ['devices', 'issues'],
      order: { createdAt: 'DESC' },
      take: limit,
      skip,
    });

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string) {
    const part = await this.partRepository.findOne({
      where: { id },
      relations: ['devices', 'issues'],
    });

    if (!part) {
      throw new NotFoundException(`Part with ID ${id} does not exist.`);
    }

    return part;
  }

  async update(id: string, updatePartDto: UpdatePartDto) {
    const { deviceIds, issueIds, ...partData } = updatePartDto;

    // Update slug if name changes without a custom slug
    if (partData.name && !partData.slug) {
      partData.slug = slugify(partData.name);
    }

    const part = await this.partRepository.preload({
      id,
      ...partData,
    });

    if (!part) {
      throw new NotFoundException(`Part with ID ${id} does not exist.`);
    }

    // Update the list of supported devices
    if (deviceIds !== undefined) {
      part.devices =
        deviceIds.length > 0
          ? await this.deviceRepository.findBy({ id: In(deviceIds) })
          : [];
    }

    const updatedPart = await this.partRepository.save(part);

    // Update the attached list of issues (processed via the Owner side table)
    if (issueIds !== undefined) {
      const currentIssues = await this.issueRepository.find({
        where: { parts: { id: updatedPart.id } },
        relations: ['parts'],
      });

      // Remove part from deselected issues
      for (const issue of currentIssues) {
        if (!issueIds.includes(issue.id)) {
          issue.parts = issue.parts.filter((p) => p.id !== updatedPart.id);
          await this.issueRepository.save(issue);
        }
      }

      // Add part to newly selected issues
      if (issueIds.length > 0) {
        const targetIssues = await this.issueRepository.find({
          where: { id: In(issueIds) },
          relations: ['parts'],
        });
        for (const issue of targetIssues) {
          const existingParts = issue.parts || [];
          if (!existingParts.some((p) => p.id === updatedPart.id)) {
            issue.parts = [...existingParts, updatedPart];
            await this.issueRepository.save(issue);
          }
        }
      }
    }

    return this.findOne(updatedPart.id);
  }

  async remove(id: string) {
    const part = await this.findOne(id);

    // Query the join table directly to detect any linked diagnostic issues accurately
    const linkedIssues: { title: string }[] = await this.partRepository.manager.query(
      `
      SELECT DISTINCT i.title
      FROM issues i
      INNER JOIN issue_parts ip ON ip.issue_id = i.id
      WHERE ip.part_id = $1
      `,
      [id],
    );

    if (linkedIssues.length > 0) {
      const issueTitles = linkedIssues.map((i) => i.title).join(', ');
      throw new ConflictException(
        `Cannot delete "${part.name}" because it is currently assigned to diagnostic issue(s): ${issueTitles}. Please unlink this part in the Issue Catalog before deleting.`,
      );
    }

    try {
      await this.partRepository.remove(part);
      return { message: `Part "${part.name}" deleted successfully.` };
    } catch (error: any) {
      if (error?.code === '23503' || error?.driverError?.code === '23503') {
        throw new ConflictException(
          `Cannot delete "${part.name}" because it is still referenced by existing records in the system.`,
        );
      }
      throw error;
    }
  }


}
