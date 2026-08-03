import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IssuesService } from './issues.service';
import { IssuesController } from './issues.controller';
import { Issue } from './entities/issue.entity';
import { AiModule } from '../ai/ai.module';
import { Device } from '../devices/entities/device.entity';
import { Part } from '../parts/entities/part.entity'; 

@Module({
  imports: [
    AiModule,
    TypeOrmModule.forFeature([Issue, Device, Part]), 
  ],
  controllers: [IssuesController],
  providers: [IssuesService],
  exports: [IssuesService], 
})
export class IssuesModule {}
