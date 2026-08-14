import { IsString, IsNotEmpty, IsOptional, IsUUID, IsArray } from 'class-validator';

export class CreateIssueDto {
  @IsString()
  @IsNotEmpty({ message: 'Error headers cannot be left blank.' })
  title: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsString()
  @IsOptional()
  causes?: string;

  @IsString()
  @IsOptional()
  solutions?: string;

  @IsUUID('4', { message: 'The deviceId must be a valid UUID string.' })
  @IsNotEmpty({ message: 'Device ID cannot be left blank.' })
  deviceId: string;

  @IsOptional()
  @IsString({ message: 'Symptoms must be a string.' }) 
  symptoms?: string;

  // List of IDs of related replacement parts
  @IsArray()
  @IsUUID('4', { each: true, message: 'Each partId must be a valid UUID.' })
  @IsOptional()
  partIds?: string[];
}