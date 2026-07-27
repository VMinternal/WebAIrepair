import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards, ParseUUIDPipe, } from '@nestjs/common';
import { UsersService } from './users.service';
import { User } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { UserRole } from 'src/common/enums/role.enum';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard) //Secure the entire Controller.
@Roles(UserRole.ADMIN) //ONLY the Admin has the right to perform these actions.
export class UsersController {
  constructor(private readonly usersService: UsersService) {}


  @Post()
  async create(@Body() createUserDto: CreateUserDto): Promise<Omit<User, 'passwordHash'>> {
    return await this.usersService.create(createUserDto);
  }

  /**
   * 🔒 GET USER LIST (Only Admins are allowed)
   * 
   */
  @Get()
  async findAll() {
    return await this.usersService.findAll();
  }

 
  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string): Promise<User> {
    return await this.usersService.findOne(id);
  }

 @Patch(':id')
async update(
  @Param('id', ParseUUIDPipe) id: string,
  @Body() updateUserDto: UpdateUserDto,
  @CurrentUser('id') currentAdminId: string, 
) {
  return await this.usersService.update(id, updateUserDto, currentAdminId);
}

@Delete(':id')
async remove(
  @Param('id', ParseUUIDPipe) id: string,
  @CurrentUser('id') currentAdminId: string, 
) {
  return await this.usersService.remove(id, currentAdminId);
}
}
