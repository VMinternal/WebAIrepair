import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, Like } from 'typeorm';
import { Part } from './entities/part.entity';
import { Device } from '../devices/entities/device.entity';
import { Issue } from '../issues/entities/issue.entity';
import { CreatePartDto } from './dto/create-part.dto';
import { UpdatePartDto } from './dto/update-part.dto';
import { QueryPartDto } from './dto/query-part.dto';

// Helper function to generate a URL-friendly slug.
function slugify(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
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

    // Automatically generate a slug if the client does not provide one.
    if (!partData.slug && partData.name) {
      partData.slug = slugify(partData.name);
    }

    const part = this.partRepository.create(partData);

    // Handling the Device relationship (Part is the Owner side of part_devices)
    if (deviceIds && deviceIds.length > 0) {
      part.devices = await this.deviceRepository.findBy({ id: In(deviceIds) });
    }

    const savedPart = await this.partRepository.save(part);

    // Handling the relationship with Issues (where the Issue is the "Owner" side of `issue_parts`).
    if (issueIds && issueIds.length > 0) {
      const issues = await this.issueRepository.findBy({ id: In(issueIds) });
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
    skip: skip,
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
      throw new NotFoundException(`Linh kiện với ID ${id} không tồn tại`);
    }

    return part;
  }

  async update(id: string, updatePartDto: UpdatePartDto) {
    const { deviceIds, issueIds, ...partData } = updatePartDto;

    // If the name is changed without passing a new slug, the slug is updated.
    if (partData.name && !partData.slug) {
      partData.slug = slugify(partData.name);
    }

    const part = await this.partRepository.preload({
      id,
      ...partData,
    });

    if (!part) {
      throw new NotFoundException(`Linh kiện với ID ${id} không tồn tại`);
    }

    // Update the list of supported devices
    if (deviceIds !== undefined) {
      part.devices = deviceIds.length > 0
        ? await this.deviceRepository.findBy({ id: In(deviceIds) })
        : [];
    }

    const updatedPart = await this.partRepository.save(part);

    // Update the attached list of issues (processed via the Owner Side table).
    if (issueIds !== undefined) {
      const currentIssues = await this.issueRepository.find({
        where: { parts: { id: updatedPart.id } },
        relations: ['parts'],
      });

      //Remove components from deselected issues.
      for (const issue of currentIssues) {
        if (!issueIds.includes(issue.id)) {
          issue.parts = issue.parts.filter((p) => p.id !== updatedPart.id);
          await this.issueRepository.save(issue);
        }
      }

      // Add components to the selected new issues.
      if (issueIds.length > 0) {
        const targetIssues = await this.issueRepository.findBy({ id: In(issueIds) });
        for (const issue of targetIssues) {
          const loadedIssue = await this.issueRepository.findOne({
            where: { id: issue.id },
            relations: ['parts'],
          });
          if (loadedIssue && !loadedIssue.parts.some((p) => p.id === updatedPart.id)) {
            loadedIssue.parts.push(updatedPart);
            await this.issueRepository.save(loadedIssue);
          }
        }
      }
    }

    return this.findOne(updatedPart.id);
  }

  async remove(id: string) {
    const part = await this.findOne(id);
    return await this.partRepository.remove(part);
  }
}