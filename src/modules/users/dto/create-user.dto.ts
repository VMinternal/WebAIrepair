import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MinLength, IsOptional, IsIn, IsBoolean, } from 'class-validator';
import { UserRole } from 'src/common/enums/role.enum';

export class CreateUserDto {
  @IsEmail({}, { message: 'The email is not in the correct format!' })
  @IsNotEmpty({ message: 'The email address cannot be left blank!' })
  email: string; 

  @IsString()
  @IsNotEmpty({ message: 'The password cannot be left blank!' })
  @MinLength(6, { message: 'The password must contain at least 6 characters!' })
  password: string; 

  @IsString()
  @IsOptional()
  fullname?: string;

  @IsString()
  @IsOptional()
  name: string;

  @IsString()
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsIn(['admin', 'technician', 'user'], { message: 'Invalid role!' })
  role?: UserRole; 

  @IsBoolean({ message: '`isActive` must be of type boolean (true/false)!' })
  @IsOptional()
  isActive?: boolean;
}
