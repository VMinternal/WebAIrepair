import { Controller, Get, Post, Body, Patch, Param, Delete, HttpCode, HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { SymptomsService } from './symptoms.service';
import { CreateSymptomDto } from './dto/create-symptom.dto';
import { UpdateSymptomDto } from './dto/update-symptom.dto';
import { SearchSymptomDto } from './dto/search-symptom.dto';

@Controller('symptoms')
export class SymptomsController {
  constructor(private readonly symptomsService: SymptomsService) {}

  // Symptom Creation API + Automatic Vector Conversion
  @Post('advanced')
  createAdvanced(@Body() createSymptomDto: CreateSymptomDto) {
    return this.symptomsService.createAdvancedSymptom(createSymptomDto);
  }

  // AI Diagnostics API / Vector Similarity Search
  @Post('search')
  @HttpCode(HttpStatus.OK)
  searchSimilarSymptoms(@Body() dto: SearchSymptomDto) {
    return this.symptomsService.searchSimilar(dto);
  }

  // Get the full list of symptoms
  @Get()
  getAllSymptoms() {
    return this.symptomsService.getAllSymptoms();
  }

  //Retrieve details for a specific symptom by UUID.
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.symptomsService.findOne(id); 
  }

  // Update symptoms by UUID
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string, 
    @Body() updateSymptomDto: UpdateSymptomDto,
  ) {
    return this.symptomsService.update(id, updateSymptomDto);
  }

  // Delete symptom by UUID
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.symptomsService.remove(id); // ✅ Đã xóa dấu +
  }
}
