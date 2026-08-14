import { IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class SearchSymptomDto {
 @IsNotEmpty({ message: 'The search field cannot be left blank.' })
  @IsString({ message: 'The search query must be a string of text.' })
  @Length(5, 500, { message: 'The description of the symptom you are looking for must be between 5 and 500 characters.' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value)
  query!: string;

  // Add a deviceId field (UUID format) for dynamic filtering by device model.
  @IsOptional()
  @IsUUID('4', { message: 'The device ID must be in valid UUID format.' })
  deviceId?: string;

  //The TopK slider on the UI Playground (default range: 1–20)
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'topK must be a number.' })
  @Min(1)
  @Max(20)
  topK?: number;

  //The threshold corresponds to the Similarity threshold slider (ranging from 0.0 to 1.0).
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'threshold must be a number.' })
  @Min(0)
  @Max(1)
  threshold?: number;

  // Add a warrantyPeriod field to dynamically filter by warranty period.
  @IsOptional()
  @IsString({ message: 'The warranty period must be a string.' })
  warrantyPeriod?: string;
}