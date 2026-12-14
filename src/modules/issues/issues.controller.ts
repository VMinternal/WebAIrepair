import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  ParseUUIDPipe,
  UseGuards,
  BadGatewayException,
  DefaultValuePipe,
  ParseArrayPipe,
  ParseIntPipe,
} from '@nestjs/common';
import { IssuesService } from './issues.service';
import { CreateIssueDto } from './dto/create-issue.dto';
import { UpdateIssueDto } from './dto/update-issue.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { UserRole } from 'src/common/enums/role.enum';

@Controller('issues')
export class IssuesController {
  constructor(private readonly issuesService: IssuesService) {}

  // Search using AI Vector Search
  // GET /issues/search-ai?query=screen flashing blue
  @Get('search-ai')
  searchAi(@Query('query') query: string) {
    if (!query || query.trim() === '') {
      throw new BadGatewayException('The search query cannot be left blank.');
    }
    return this.issuesService.searchAi(query);
  }

  // Get a list of all issues
  // GET /issues?deviceId=...&page=1&limit=10
  @Get()
  findAll(
    @Query('deviceId') deviceId?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit?: number,
  ) {
    return this.issuesService.findAll(deviceId, page, limit);
  }

  @Post('sync-embeddings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  syncEmbeddings() {
  return this.issuesService.syncAllEmbeddings();
  }

  // Retrieve details of 1 Issue
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.issuesService.findOne(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  @Post()
  create(@Body() createIssueDto: CreateIssueDto) {
    return this.issuesService.create(createIssueDto);
  }

  // Update Issue
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateIssueDto: UpdateIssueDto,
  ) {
    return this.issuesService.update(id, updateIssueDto);
  }

  // Delete Issue
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.issuesService.remove(id);
  }
}