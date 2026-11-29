import { BadRequestException, ConflictException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike, QueryFailedError } from 'typeorm';
import { Device } from './entities/device.entity';
import { CreateDeviceDto } from './dto/create-device.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';
import { QueryDeviceDto } from './dto/query-device.dto';

export interface FindOneOptions {
  includeRelations?: boolean;
  relations?: string[];
}

@Injectable()
export class DevicesService {
  constructor(
    @InjectRepository(Device)
    private readonly deviceRepository: Repository<Device>,
  ) {}

  async create(createDeviceDto: CreateDeviceDto): Promise<Device> {
    const { brand, model } = createDeviceDto;

    // Duplicate check
    const existingDevice = await this.deviceRepository.findOne({
      where: { brand, model },
    });

    if (existingDevice) {
      throw new ConflictException(
        `Device "${brand} - ${model}" already exists in the system.`
      );
    }

    // Create an instance in RAM
    const device = this.deviceRepository.create(createDeviceDto);

    // Save with error handling
    try {
      return await this.deviceRepository.save(device);
    } catch (error) {
      // Postgres 23505: Unique Constraint Violation (Race Condition)
      if (error instanceof QueryFailedError && (error as any).code === '23505') {
        throw new ConflictException(`Device "${brand} - ${model}" was created by another request.`);
      }

      // Hide raw SQL errors from client
      throw new InternalServerErrorException('An error occurred while creating the new device.');
    }
  }

  async findAll(query: QueryDeviceDto) {
    const { search, page = 1, limit = 10 } = query;
    const skip = (page - 1) * limit;

    const where = search
      ? [
          { brand: ILike(`%${search}%`) },
          { model: ILike(`%${search}%`) },
        ]
      : {};

    const [data, total] = await this.deviceRepository.findAndCount({
      where,
      order: { brand: 'ASC', model: 'ASC' },
      take: limit,
      skip,
    });

    return {
      data,
      meta: {
       totalItems: total,
        itemCount: data.length,
        itemsPerPage: Number(limit),
        totalPages: Math.ceil(total / limit),
        currentPage: Number(page),
      },
    };
  }

  async findOne(id: string, options: FindOneOptions = {}): Promise<Device> {
    const { includeRelations = true, relations } = options;

    let relationsToLoad: string[] = [];
    if (relations) {
      relationsToLoad = relations;
    } else if (includeRelations) {
      relationsToLoad = ['parts', 'issues'];
    }

    try {
      const device = await this.deviceRepository.findOne({
        where: { id },
        relations: relationsToLoad,
      });

      if (!device) {
        throw new NotFoundException(`Device with ID "${id}" was not found.`);
      }

      return device;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      // Postgres 22P02: Invalid UUID format
      if (error instanceof QueryFailedError && (error as any).code === '22P02') {
        throw new BadRequestException(`ID "${id}" is not a valid UUID.`);
      }

      throw new InternalServerErrorException('An error occurred while retrieving device information.');
    }
  }

  async update(id: string, updateDeviceDto: UpdateDeviceDto): Promise<Device> {
    if (!updateDeviceDto || Object.keys(updateDeviceDto).length === 0) {
      throw new BadRequestException('Please provide at least one field to update.');
    }

    const device = await this.deviceRepository.preload({
      id,
      ...updateDeviceDto,
    });

    if (!device) {
      throw new NotFoundException(`Device with ID "${id}" does not exist.`);
    }

    if (updateDeviceDto.brand || updateDeviceDto.model) {
      const existingDevice = await this.deviceRepository.findOne({
        where: {
          brand: device.brand,
          model: device.model,
        },
      });

      if (existingDevice && existingDevice.id !== id) {
        throw new ConflictException(
          `Device "${device.brand} - ${device.model}" already exists in the system.`
        );
      }
    }

    try {
      return await this.deviceRepository.save(device);
    } catch (error) {
      if (error instanceof QueryFailedError && (error as any).code === '23505') {
        throw new ConflictException('The updated data violates a unique constraint in the database.');
      }
      
      throw new InternalServerErrorException('An error occurred while updating the device.');
    }
  }

  async remove(id: string): Promise<void> {
    const device = await this.findOne(id, { includeRelations: false });

    try {
      await this.deviceRepository.remove(device);
    } catch (error) {
      // Postgres 23503: Foreign Key Violation
      if (error instanceof QueryFailedError && (error as any).code === '23503') {
        throw new ConflictException(
          `Cannot delete device "${device.brand} - ${device.model}" because it is linked to active Issues, Appointments, or Parts.`
        );
      }

      throw new InternalServerErrorException('An error occurred while deleting the device.');
    }
  }
}