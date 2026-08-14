import { IsString, IsNotEmpty, IsOptional, IsNumber, Min, Max } from 'class-validator';

export class TestSearchDto {
  @IsString({ message: 'queryText must be a string' })
  @IsNotEmpty({ message: 'The search content cannot be left blank.' })
  queryText!: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(20)
  topK?: number = 5;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  minSimilarity?: number = 0.5;
}