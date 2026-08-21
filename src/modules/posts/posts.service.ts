import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Post } from './entities/post.entity';
import { Tag } from './entities/tag.entity';
import { CreatePostDto } from './dto/create-post.dto';
import { UpdatePostDto } from './dto/update-post.dto';
import { PostStatus } from 'src/common/enums/post-status.enum';

@Injectable()
export class PostsService {
  constructor(
    @InjectRepository(Post)
    private readonly postRepository: Repository<Post>,
    @InjectRepository(Tag)
    private readonly tagRepository: Repository<Tag>,
  ) {}

  // CREATE NEW POST
  async create(createPostDto: CreatePostDto, authorId: string): Promise<Post> {
    const { tagIds, title, ...rest } = createPostDto;
    const slug = await this.generateUniqueSlug(title);

    let tags: Tag[] = [];
    if (tagIds && tagIds.length > 0) {
      tags = await this.tagRepository.findBy({ id: In(tagIds) });
    }

    const newPost = this.postRepository.create({
      ...rest,
      title,
      slug,
      authorId,
      tags,
    });

    const savedPost = await this.postRepository.save(newPost);
    // Returns article information along with author and tag details.
    return this.findOne(savedPost.id);
  }

  // Retrieve list of articles (pagination + search)
  async findAll(
    query: {
      page?: number;
      limit?: number;
      search?: string;
      status?: PostStatus;
      tagId?: string;
    } = {},
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Number(query.limit) || 10);
    const skip = (page - 1) * limit;

    const queryBuilder = this.postRepository
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.tags', 'tags');

    if (query.status) {
      queryBuilder.andWhere('post.status = :status', { status: query.status });
    }

    if (query.search) {
      queryBuilder.andWhere(
        '(post.title ILIKE :search OR post.content ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    if (query.tagId) {
      queryBuilder.andWhere('tags.id = :tagId', { tagId: query.tagId });
    }

    const [data, total] = await queryBuilder
      .orderBy('post.createdAt', 'DESC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // VIEW ARTICLE DETAILS (SECURE & ACCURATE)
 async findOne(idOrSlug: string): Promise<Post> {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        idOrSlug,
      );

    const queryBuilder = this.postRepository
      .createQueryBuilder('post')
      .leftJoinAndSelect('post.author', 'author')
      .leftJoinAndSelect('post.tags', 'tags');

    if (isUuid) {
      queryBuilder.where('post.id = :idOrSlug', { idOrSlug });
    } else {
      queryBuilder.where('post.slug = :idOrSlug', { idOrSlug });
    }

    const post = await queryBuilder.getOne();

    if (!post) {
      throw new NotFoundException('Post not found');
    }

    return post;
  }

  // ARTICLE UPDATES
  async update(
    id: string,
    updatePostDto: UpdatePostDto,
    currentUser: { id: string; role: string },
  ): Promise<Post> {
    const post = await this.findOne(id);

    if (post.authorId !== currentUser.id && currentUser.role !== 'ADMIN') {
      throw new ForbiddenException('You do not have permission to edit this post');
    }

    const { tagIds, title, ...rest } = updatePostDto;

    if (title && title !== post.title) {
      post.title = title;
      post.slug = await this.generateUniqueSlug(title, id);
    }

    if (tagIds !== undefined) {
      post.tags = tagIds.length > 0 ? await this.tagRepository.findBy({ id: In(tagIds) }) : [];
    }

    Object.assign(post, rest);
    await this.postRepository.save(post);

    return this.findOne(id);
  }

  // DELETE POST
  async remove(id: string, currentUser: { id: string; role: string }): Promise<{ message: string }> {
    const post = await this.findOne(id);

    if (post.authorId !== currentUser.id && currentUser.role !== 'ADMIN') {
      throw new ForbiddenException('You do not have permission to delete this post');
    }

    await this.postRepository.remove(post);
    return { message: 'Post deleted successfully' };
  }

  // Function to Automatically Generate Slugs
  private async generateUniqueSlug(title: string, currentPostId?: string): Promise<string> {
    const baseSlug = title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .replace(/[^a-z0-9 -]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-');

    let slug = baseSlug;
    let count = 1;

    while (true) {
      const existing = await this.postRepository.findOne({ where: { slug } });
      if (!existing || existing.id === currentPostId) {
        break;
      }
      slug = `${baseSlug}-${count++}`;
    }

    return slug;
  }
}