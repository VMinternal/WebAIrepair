import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from './entities/user.entity';
import { UserRole } from '../../common/enums/role.enum';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';


@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>, 
  ) {}

  async create(createUserDto: CreateUserDto): Promise<Omit<User, 'passwordHash'>> {
    const { password, email, fullname, name, role, isActive } = createUserDto;

    // Encrypt your password using Salt Round = 10 (a secure encryption standard).
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Create a new user object with a secured password.
    const newUser = this.userRepository.create({
      email: email.toLowerCase().trim(), // Standardize emails to lowercase.
      passwordHash: hashedPassword,
      fullname: fullname || name,
      role: role || UserRole.USER,
      isActive: isActive !== undefined ? isActive : true,
    });

    try {
      const savedUser = await this.userRepository.save(newUser);
      
      // Hide the password before returning it to the frontend to ensure security.
      const { passwordHash: _, ...result } = savedUser;
      return result;
    } catch (error) {
      // Error code '23505' indicates a Unique Violation error (duplicate column, such as Email) in PostgreSQL.
      if ((error as any).code === '23505') {
        throw new ConflictException(`Email "${email}" It already exists on the system!`);
      }
      throw new InternalServerErrorException('System error, unable to create an account at this time.');
    }
  }

 async findAll(
  role?: UserRole,
  search?: string,
  page: number = 1,
  limit: number = 10,
) {
  const skip = (page - 1) * limit;

  const queryBuilder = this.userRepository
    .createQueryBuilder('user')
    // Select only secure fields and hide passwords/hash.
    .select([
      'user.id',
      'user.email',
      'user.fullname',
      'user.role',
      'user.isActive',
      'user.createdAt',
      'user.updatedAt',
    ])
    .orderBy('user.createdAt', 'DESC');
    

  // Filter by Job Title (ADMIN, TECHNICIAN, etc.) if uploading.
  if (role) {
    queryBuilder.andWhere('user.role = :role', { role });
  }

  // Search by Email or Full Name (case-insensitive)
  if (search) {
    queryBuilder.andWhere(
      '(user.fullname ILIKE :search OR user.email ILIKE :search)',
      { search: `%${search}%` },
    );
  }

  // Run a query to get a list plus the total number of records.
  const [data, total] = await queryBuilder
    .skip(skip)
    .take(limit)
    .getManyAndCount();

  return {
    data,
    meta: {
      totalItems: total,
      itemCount: data.length,
      itemsPerPage: limit,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
    },
  };
}

 async findOne(id: string): Promise<User> {
    const user = await this.userRepository.findOne({
      where: { id },
      select: ['id', 'email', 'fullname', 'role', 'isActive', 'createdAt', 'updatedAt'],
    });

    if (!user) {
      throw new NotFoundException(`No members with ID found: ${id}`);
    }

    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return await this.userRepository.findOne({
      where: { email: email.toLowerCase().trim() },
      select: ['id', 'email', 'passwordHash', 'role','fullname', 'isActive'],
    });
  }

  async update(id: string, updateUserDto: UpdateUserDto, currentAdminId?: string): Promise<Omit<User, 'passwordHash'>> {
   
    if (currentAdminId && id === currentAdminId) {
      throw new BadGatewayException('You cannot delete or demote yourself!');
    }

    const user = await this.userRepository.findOneBy({ id });
    
    if (!user) throw new NotFoundException('No members were found to update.');

    const { password, ...rest } = updateUserDto;
    Object.assign(user, rest);
    if (password) {
      const salt = await bcrypt.genSalt(10);
      user.passwordHash = await bcrypt.hash(password, salt);
    }

    const updatedUser = await this.userRepository.save(user);
    const { passwordHash: _, ...result } = updatedUser;
    return result;
  }

  async remove(id: string, currentUser: User): Promise<{ message: string }> {
   if (id === currentUser.id) {
    throw new BadRequestException('You cannot delete your own account yourself.');
  }

  const targetUser = await this.userRepository.findOne({ where: { id } });
  if (targetUser?.role === UserRole.ADMIN) {
    throw new ForbiddenException('Cannot delete the Administrator account.');
  }

    await this.userRepository.delete(id);
    return { message: 'User successfully deleted.' };
  }
}
