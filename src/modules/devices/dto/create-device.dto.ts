import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

export class CreateDeviceDto {
  @IsString({ message: 'Brand must be a string of characters.' })
  @IsNotEmpty({ message: 'Brand cannot be left blank.' })
  @MaxLength(100, { message: 'Brand names should not exceed 100 characters.' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  brand: string;

  @IsString({ message: 'The model must be a string.' })
  @IsNotEmpty({ message: 'The model cannot be left blank.' })
  @MaxLength(100, { message: 'The model number must not exceed 100 characters.' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  model: string;
}