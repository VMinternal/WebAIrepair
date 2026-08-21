import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { PostsService } from './posts.service';
import { CreatePostDto } from './dto/create-post.dto';
import { UpdatePostDto } from './dto/update-post.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { GetUser } from 'src/auth/decorators/get-user.decorator';
import { UserRole } from 'src/common/enums/role.enum';
import { PostStatus } from 'src/common/enums/post-status.enum';

@Controller('posts')
export class PostsController {
  constructor(private readonly postsService: PostsService) {}

  // View the list of articles (By default, only retrieves PUBLISHED articles).
  @Get()
  findAll(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('tagId') tagId?: string,
  ) {
    return this.postsService.findAll({
      page,
      limit,
      search,
      tagId,
      status: PostStatus.PUBLISHED,
    });
  }

  // Admin views all posts (including drafts)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  @Get('admin/all')
  findAllForAdmin(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('status') status?: PostStatus,
  ) {
    return this.postsService.findAll({ page, limit, search, status });
  }

  // View article details via ID or Slug
  @Get(':idOrSlug')
  findOne(@Param('idOrSlug') idOrSlug: string) {
    return this.postsService.findOne(idOrSlug);
  }

  // Only Admins and Technicians/Authors can create new posts.
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  @Post()
  create(
    @Body() createPostDto: CreatePostDto,
    @GetUser('id') userId: string, // Automatically retrieve authorId from the token.
  ) {
    return this.postsService.create(createPostDto, userId);
  }

  //Edit post (Service checks: Only the author or an admin is permitted to edit).
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updatePostDto: UpdatePostDto,
    @GetUser() user: { id: string; role: string },
  ) {
    return this.postsService.update(id, updatePostDto, user);
  }

  // Delete post (Service checks: Only the author or an admin is permitted to delete it)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.TECHNICIAN)
  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @GetUser() user: { id: string; role: string },
  ) {
    return this.postsService.remove(id, user);
  }
}