import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreateAppointmentDto,
  QueryAppointmentDto,
  UpdateStatusDto,
  UpdateTechReportDto,
} from './dto/create-appointment.dto';
import { UpdateAppointmentDto } from './dto/update-appointment.dto';
import { AppointmentStatus } from 'src/common/enums/appointment-status.enum';
import { InjectRepository } from '@nestjs/typeorm';
import { Appointment } from './entities/appointment.entity';
import { isUUID } from 'class-validator';
import { DataSource, ILike, Repository } from 'typeorm';
import { Device } from '../devices/entities/device.entity';
import { Issue } from '../issues/entities/issue.entity';

@Injectable()
export class AppointmentsService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,

    @InjectRepository(Device)
    private readonly deviceRepository: Repository<Device>,

    @InjectRepository(Issue)
    private readonly issueRepository: Repository<Issue>,

    private dataSource: DataSource,
  ) {}

  // PUBLIC / CUSTOMER: Search appointment progress by phone number
  async findByPhone(phone: string) {
    if (!phone) {
      throw new BadRequestException('Phone number must be provided.');
    }

    return await this.appointmentRepository.find({
      where: { phone: ILike(`%${phone.trim()}%`) },
      relations: ['device', 'issue'],
      order: { createdAt: 'DESC' },
    });
  }

  // Customer / Public creates a new appointment
  async create(
    createAppointmentDto: CreateAppointmentDto,
    userId?: string,
  ): Promise<Appointment> {
    // Initialize estimated price from DTO or default to 0
    let estimatedPrice = createAppointmentDto.totalPrice || 0;

    const modelName = createAppointmentDto.deviceModel;
    let foundDevice: Device | null = null;

    if (modelName) {
      try {
        foundDevice = await this.deviceRepository.findOne({
          where: { model: ILike(`%${modelName.trim()}%`) },
        });
      } catch (dbError) {
        console.error('Device search error:', dbError);
      }
    }

    // Automatically calculate estimated price from associated parts if not provided
    if (!estimatedPrice && createAppointmentDto.issueId) {
      try {
        const foundIssue = await this.issueRepository.findOne({
          where: { id: createAppointmentDto.issueId },
          relations: ['parts'], // Load Many-to-Many parts relation
        });

        if (foundIssue && foundIssue.parts && foundIssue.parts.length > 0) {
          estimatedPrice = foundIssue.parts.reduce((total, part) => {
            const partPrice = Number(part.price) || 0;
            return total + partPrice;
          }, 0);
        }
      } catch (dbError) {
        console.error('Issue search error:', dbError);
      }
    }

    const newAppointment = this.appointmentRepository.create({
      customerName: createAppointmentDto.customerName,
      phone: createAppointmentDto.phone,
      device: foundDevice
        ? foundDevice
        : createAppointmentDto.deviceId
        ? { id: createAppointmentDto.deviceId }
        : undefined,
      issueId: createAppointmentDto.issueId,
      issueDescription: createAppointmentDto.issueDescription,
      totalPrice: estimatedPrice,
      appointmentDate: createAppointmentDto.appointmentDate
        ? new Date(createAppointmentDto.appointmentDate)
        : new Date(),
      status: AppointmentStatus.PENDING,
    });

    try {
      return await this.appointmentRepository.save(newAppointment);
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23503'
      ) {
        throw new BadRequestException(
          'The submitted device or error code does not exist in the system.',
        );
      }
      throw new BadRequestException(
        'The system is busy; please try again later.',
      );
    }
  }

  // TECH: Retrieve the list of unassigned appointments (Job Board)
  async findAvailableJobs(query: QueryAppointmentDto) {
    const { page = 1, limit = 10, search } = query;
    const skip = (page - 1) * limit;

    const queryBuilder = this.appointmentRepository
      .createQueryBuilder('appointment')
      .leftJoinAndSelect('appointment.device', 'device')
      .leftJoinAndSelect('appointment.issue', 'issue')
      .where('appointment.status = :status', {
        status: AppointmentStatus.PENDING,
      })
      .andWhere('appointment.technicianId IS NULL')
      .orderBy('appointment.createdAt', 'DESC')
      .skip(skip)
      .take(limit);

    if (search) {
      queryBuilder.andWhere(
        '(appointment.customerName ILIKE :search OR appointment.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // TECH: Claim appointment from the job marketplace
  async claimAppointment(id: string, techId: string) {
    const appointment = await this.findOne(id);

    // Check if the order has already been accepted by a technician
    if (appointment.technicianId) {
      const techName = appointment.technician?.fullname || 'another technician';
      throw new BadRequestException(
        `This appointment has already been claimed by ${techName}!`,
      );
    }

    appointment.technicianId = techId;
    appointment.status = AppointmentStatus.ASSIGNED;

    return await this.appointmentRepository.save(appointment);
  }

  // TECH: Retrieve jobs assigned specifically to the logged-in technician
  async findAllForTech(techId: string, query: QueryAppointmentDto) {
    const { page = 1, limit = 10, search, status } = query;
    const skip = (page - 1) * limit;

    const queryBuilder = this.appointmentRepository
      .createQueryBuilder('appointment')
      .leftJoinAndSelect('appointment.device', 'device')
      .leftJoinAndSelect('appointment.issue', 'issue')
      .where('appointment.technicianId = :techId', { techId })
      .orderBy('appointment.createdAt', 'DESC')
      .skip(skip)
      .take(limit);

    if (status) {
      queryBuilder.andWhere('appointment.status = :status', { status });
    }

    if (search) {
      queryBuilder.andWhere(
        '(appointment.customerName ILIKE :search OR appointment.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // TECH: Update repair progress status
  async updateStatusByTech(id: string, techId: string, dto: UpdateStatusDto) {
    const appointment = await this.findOne(id);

    if (appointment.technicianId !== techId) {
      throw new BadRequestException(
        'You are not the assigned technician for this appointment.',
      );
    }

    appointment.status = dto.status;
    return await this.appointmentRepository.save(appointment);
  }

  // TECH: Update Technical Report (Notes & Components Used)
  async updateReportByTech(
    id: string,
    techId: string,
    dto: UpdateTechReportDto,
  ) {
    const appointment = await this.findOne(id);

    if (appointment.technicianId !== techId) {
      throw new BadRequestException(
        'You are not the assigned technician for this appointment.',
      );
    }

    this.appointmentRepository.merge(appointment, {
      techNotes: dto.techNotes,
      ...(dto.usedParts && { usedParts: dto.usedParts }),
      ...(dto.images && { images: dto.images }),
      ...(dto.totalPrice !== undefined && { totalPrice: dto.totalPrice }),
    });

    return await this.appointmentRepository.save(appointment);
  }

  // ADMIN/TECH: Retrieve all appointments overview
  async findAll(query?: QueryAppointmentDto) {
    const { page = 1, limit = 10, search, status, phone } = query || {};
    const skip = (page - 1) * limit;

    const queryBuilder = this.appointmentRepository
      .createQueryBuilder('appointment')
      .leftJoinAndSelect('appointment.device', 'device')
      .leftJoinAndSelect('appointment.issue', 'issue')
      .leftJoinAndSelect('appointment.technician', 'technician')
      .orderBy('appointment.createdAt', 'DESC')
      .skip(skip)
      .take(limit);

    if (status) {
      queryBuilder.andWhere('appointment.status = :status', { status });
    }

    if (phone) {
      queryBuilder.andWhere('appointment.phone LIKE :phone', {
        phone: `%${phone}%`,
      });
    }

    if (search) {
      queryBuilder.andWhere(
        '(appointment.customerName ILIKE :search OR appointment.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // Retrieve details for one appointment
  async findOne(id: string): Promise<Appointment> {
    if (!isUUID(id)) {
      throw new BadRequestException(`ID '${id}' is invalid.`);
    }
    const appointment = await this.appointmentRepository.findOne({
      where: { id },
      relations: ['device', 'issue', 'technician'],
    });
    if (!appointment) {
      throw new NotFoundException(`Appointment with ID ${id} not found.`);
    }
    return appointment;
  }

  // Update general information (Admin / User)
  async update(
    id: string,
    updateAppointmentDto: UpdateAppointmentDto,
  ): Promise<Appointment> {
    const appointment = await this.findOne(id);
    const { deviceId, issueId, appointmentDate, ...remainingData } =
      updateAppointmentDto;

    if (deviceId) { 
      const deviceExists = await this.dataSource
        .getRepository(Device)
        .findOneBy({ id: deviceId });
      if (!deviceExists) {
        throw new BadRequestException(`Device ID '${deviceId}' does not exist.`);
      }
      appointment.device = deviceExists;
    }
    if (issueId) {
      const issueExists = await this.dataSource
        .getRepository(Issue)
        .findOneBy({ id: issueId });
      if (!issueExists) {
        throw new BadRequestException(
          `Issue ID '${issueId}' does not exist.`,
        );
      }
      appointment.issue = issueExists;
    }
    if (appointmentDate) {
      appointment.appointmentDate = new Date(appointmentDate);
    }

    this.appointmentRepository.merge(appointment, remainingData);
    await this.appointmentRepository.save(appointment);

    return this.findOne(id);
  }

  // Delete / Cancel appointment
  async remove(id: string): Promise<{ message: string }> {
    const appointment = await this.findOne(id);
    if (appointment.status === AppointmentStatus.COMPLETED) {
      throw new BadRequestException(
        'Completed appointments cannot be deleted.',
      );
    }
    if (appointment.status === AppointmentStatus.IN_PROGRESS) {
      throw new BadRequestException(
        'Appointments currently in progress cannot be cancelled.',
      );
    }

    await this.appointmentRepository.remove(appointment);
    return { message: `Appointment with ID ${id} successfully deleted.` };
  }
}