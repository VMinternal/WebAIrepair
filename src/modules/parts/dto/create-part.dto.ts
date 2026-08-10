import { 
  IsString, 
  IsNotEmpty, 
  IsOptional, 
  IsNumber, 
  IsArray, 
  IsUUID, 
  Min 
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreatePartDto {
  @IsString()
  @IsNotEmpty({ message: 'The domain name cannot be left blank.' })
  name: string;

  @IsString()
  @IsOptional()
  slug?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @Type(() => Number)
  @IsNumber({}, { message: 'The price must be a number.' })
  @Min(0, { message: 'The price must not be less than 0' })
  @IsOptional()
  price?: number;

  @IsString()
  @IsOptional()
  warrantyPeriod?: string;

  @IsUUID('4', { message: 'The creator ID must be a valid UUID v4 string.' })
  @IsOptional()
  createdBy?: string;

  @IsArray({ message: 'deviceIds must be an array.' })
  @IsUUID('4', { each: true, message: 'Each deviceId must be a valid UUID v4 string.' })
  @IsOptional()
  deviceIds?: string[];

  @IsArray({ message: 'issueIds must be an array.' })
  @IsUUID('4', { each: true, message: 'Each issueId must be a valid UUID v4 string.' })
  @IsOptional()
  issueIds?: string[];
}