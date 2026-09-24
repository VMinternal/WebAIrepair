import {
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AppointmentStatus } from 'src/common/enums/appointment-status.enum';

// DTO Create new appointment
export class CreateAppointmentDto {
  @IsString()
  @IsNotEmpty()
  customerName: string;

  @IsString()
  @IsNotEmpty()
  phone: string;

  @IsString()
  @IsOptional()
  deviceModel: string;

  @IsUUID()
  @IsOptional()
  deviceId?: string;

  @IsUUID()
  @IsOptional()
  issueId?: string;

  @IsString()
  @IsOptional()
  issueDescription?: string;

  @IsNumber()
  @IsOptional()
  totalPrice?: number;

  @IsDateString()
  @IsOptional()
  appointmentDate?: string;
}

// DTO List Filtering & Pagination
export class QueryAppointmentDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 10;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(AppointmentStatus)
  status?: AppointmentStatus;

  @IsOptional()
  @IsString()
  phone?: string;
}

// DTO Status Update
export class UpdateStatusDto {
  @IsNotEmpty({ message: 'The status cannot be left blank.' })
  @IsEnum(AppointmentStatus)
  status: AppointmentStatus;
}

// DTO Technical Report (Tech)
export class UpdateTechReportDto {
  @IsNotEmpty({ message: 'Technical notes must not be left blank.' })
  @IsString()
  techNotes: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  usedParts?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  totalPrice?: number;
}