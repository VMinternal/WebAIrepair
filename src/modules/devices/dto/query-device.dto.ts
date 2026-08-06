import { IsOptional, IsString, IsInt, Min, Max } from 'class-validator';
import { Type, Transform } from 'class-transformer';

export class QueryDeviceDto {
  @IsOptional()
  @IsString({ message: 'The search keyword must be a string.' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The page must be an integer.' })
  @Min(1, { message: 'Minimum page count is 1' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The number of items per page must be an integer.' })
  @Min(1, { message: 'The minimum number of items is 1.' })
  @Max(100, { message: 'The maximum number of items is 100.' })
  limit?: number = 10;
}