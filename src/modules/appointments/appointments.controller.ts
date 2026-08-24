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
import { AppointmentsService } from './appointments.service';
import {
  CreateAppointmentDto,
  QueryAppointmentDto,
  UpdateStatusDto,
  UpdateTechReportDto,
} from './dto/create-appointment.dto';
import { UpdateAppointmentDto } from './dto/update-appointment.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { Public } from 'src/common/decorators/public.decorator';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { UserRole } from 'src/common/enums/role.enum';

@Controller('appointments')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AppointmentsController {
  constructor(private readonly appointmentsService: AppointmentsService) {}

  // Check status using phone number (No token required)
  @Public()
  @Get('check-progress')
  checkProgress(@Query('phone') phone: string) {
    return this.appointmentsService.findByPhone(phone);
  }

  // Schedule a new appointment
  @Public()
  @Post()
  create(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateAppointmentDto,
  ) {
    return this.appointmentsService.create(dto, userId);
  }

  //TECH: View list of pending orders
  @Get('tech/available')
  @Roles(UserRole.TECHNICIAN, UserRole.ADMIN)
  findAvailableJobs(@Query() query: QueryAppointmentDto) {
    return this.appointmentsService.findAvailableJobs(query);
  }

  //TECH: View the technician's own list of orders.
  @Get('tech/me')
  @Roles(UserRole.TECHNICIAN, UserRole.ADMIN)
  findForTech(
    @CurrentUser('id') userId: string,
    @Query() query: QueryAppointmentDto,
  ) {
    return this.appointmentsService.findAllForTech(userId, query);
  }

  //TECH: Accepting repair orders
  @Patch('tech/:id/claim')
  @Roles(UserRole.TECHNICIAN, UserRole.ADMIN)
  claimAppointment(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.appointmentsService.claimAppointment(id, userId);
  }

  // TECH: Repair status update
  @Patch('tech/:id/status')
  @Roles(UserRole.TECHNICIAN, UserRole.ADMIN)
  updateStatusByTech(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateStatusDto,
  ) {
    return this.appointmentsService.updateStatusByTech(id, userId, dto);
  }

  // TECH: Technical & Component Report Update
  @Patch('tech/:id/report')
  @Roles(UserRole.TECHNICIAN, UserRole.ADMIN)
  updateReportByTech(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateTechReportDto,
  ) {
    return this.appointmentsService.updateReportByTech(id, userId, dto);
  }

  //ADMIN: View all appointments
  @Get()
  @Roles(UserRole.ADMIN)
  findAll(@Query() query: QueryAppointmentDto) {
    return this.appointmentsService.findAll(query);
  }

  // Dynamic route using `:id` (Must be placed after the static routes above)
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.appointmentsService.findOne(id);
  }

  // ADMIN: Update appointment details
  @Patch(':id')
  @Roles(UserRole.ADMIN)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAppointmentDto,
  ) {
    return this.appointmentsService.update(id, dto);
  }

  // ADMIN: Delete appointment
  @Delete(':id')
  @Roles(UserRole.ADMIN)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.appointmentsService.remove(id);
  }
}