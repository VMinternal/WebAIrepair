import { Module } from '@nestjs/common';
import { SymptomsService } from './symptoms.service';
import { SymptomsController } from './symptoms.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Symptom } from './entities/symptom.entity';
import { Vector } from './entities/vector.entity';
import { AiModule } from '../ai/ai.module';
import { Issue } from '../issues/entities/issue.entity';
@Module({
  imports: [
    TypeOrmModule.forFeature([Symptom, Vector, Issue]),
    AiModule,
  ],
  controllers: [SymptomsController],
  providers: [SymptomsService],
  exports: [SymptomsService],
})
export class SymptomsModule {}
