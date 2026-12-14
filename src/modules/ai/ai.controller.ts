import { Controller, Get, Post, Body, UseGuards } from '@nestjs/common';
import { AiService, ChatHistoryItem } from './ai.service';
import { TestSearchDto } from './dto/test-search.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { UserRole } from 'src/common/enums/role.enum';

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('chat')
  async chat(
    @Body('message') message: string,
    @Body('history') history?: ChatHistoryItem[],
  ) {
    const reply = await this.aiService.generateDiagnosticReply(
      message,
      Array.isArray(history) ? history : [],
    );
    return { reply };
  }

  // Retrieve Model Status & Vector DB Statistics (Admin & Technician)
  @Get('status')
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  async getStatus() {
    return this.aiService.getStatus();
  }

  // Scan and synchronize symptoms without a Vector (Admin only)
  @Post('sync')
  @Roles(UserRole.ADMIN)
  async syncMissing() {
    return this.aiService.syncMissingEmbeddings();
  }

  // Re-index the entire Vectors table (Admin only)
  @Post('reindex')
  @Roles(UserRole.ADMIN)
  async reindexAll() {
    return this.aiService.reindexAll();
  }

  // AI-based testing/diagnostic lookup (Accessible to both Admin and Tech)
  @Post('test-search')
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  async testSearch(@Body() dto: TestSearchDto) {
    return this.aiService.testSearch(
      dto.queryText,
      dto.topK,
      dto.minSimilarity,
    );
  }
}
