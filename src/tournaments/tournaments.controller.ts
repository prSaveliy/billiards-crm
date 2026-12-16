import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { user_role } from '../../generated/prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import { RetryPaymentResponseDto } from '../payments/dto/payment-response.dto';
import { CreateRegistrationDto } from './dto/create-registration.dto';
import { CreateTournamentDto } from './dto/create-tournament.dto';
import { ListTournamentsQueryDto } from './dto/list-tournaments-query.dto';
import {
  PaginatedTournamentsResponseDto,
  TournamentDetailResponseDto,
  TournamentRegistrationResponseDto,
} from './dto/tournament-response.dto';
import { UpdateRegistrationPaymentDto } from './dto/update-registration-payment.dto';
import { UpdateTournamentStatusDto } from './dto/update-tournament-status.dto';
import { UpdateTournamentDto } from './dto/update-tournament.dto';
import { TournamentsService } from './tournaments.service';

@ApiTags('Tournaments & Registrations')
@Controller('tournaments')
export class TournamentsController {
  constructor(private readonly tournamentsService: TournamentsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'List tournaments with filtering, sorting, and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedTournamentsResponseDto })
  listTournaments(
    @Query() query: ListTournamentsQueryDto,
  ): Promise<PaginatedTournamentsResponseDto> {
    return this.tournamentsService.listTournaments(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({
    summary: 'Get tournament details, sponsors, and registrations',
  })
  @ApiResponse({ status: 200, type: TournamentDetailResponseDto })
  getTournamentById(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<TournamentDetailResponseDto> {
    return this.tournamentsService.getTournamentById(id);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Post()
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create tournament with sponsors atomically (DIRECTOR/ADMIN)',
  })
  @ApiResponse({ status: 201, type: TournamentDetailResponseDto })
  createTournament(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateTournamentDto,
  ): Promise<TournamentDetailResponseDto> {
    return this.tournamentsService.createTournament(actor, dto);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Update tournament with optimistic locking (director owner or ADMIN)',
  })
  @ApiResponse({ status: 200, type: TournamentDetailResponseDto })
  @ApiResponse({ status: 409, description: 'Optimistic lock version mismatch' })
  updateTournament(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateTournamentDto,
  ): Promise<TournamentDetailResponseDto> {
    return this.tournamentsService.updateTournament(id, actor, dto);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch(':id/status')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Advance tournament status with optimistic locking (director owner or ADMIN)',
  })
  @ApiResponse({ status: 200, type: TournamentDetailResponseDto })
  @ApiResponse({ status: 409, description: 'Optimistic lock version mismatch' })
  updateTournamentStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateTournamentStatusDto,
  ): Promise<TournamentDetailResponseDto> {
    return this.tournamentsService.updateTournamentStatus(id, actor, dto);
  }

  @Post(':id/registrations')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Register player or team with pessimistic capacity locking',
  })
  @ApiResponse({ status: 201, type: TournamentRegistrationResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Tournament full or duplicate registration',
  })
  register(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateRegistrationDto,
  ): Promise<TournamentRegistrationResponseDto> {
    return this.tournamentsService.register(id, actor, dto);
  }

  @Post(':id/registrations/:regId/retry-payment')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Create a new checkout session within an active PENDING hold window (max 3 attempts)',
  })
  @ApiResponse({ status: 200, type: RetryPaymentResponseDto })
  @ApiResponse({ status: 410, description: 'Payment hold window has expired' })
  retryRegistrationPayment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('regId', new ParseUUIDPipe()) regId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<RetryPaymentResponseDto> {
    return this.tournamentsService.retryPayment(id, regId, actor);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch(':id/registrations/:regId/payment')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Update registration payment status, seed, or placement (director owner or ADMIN)',
  })
  @ApiResponse({ status: 200, type: TournamentRegistrationResponseDto })
  updateRegistrationPayment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('regId', new ParseUUIDPipe()) regId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateRegistrationPaymentDto,
  ): Promise<TournamentRegistrationResponseDto> {
    return this.tournamentsService.updateRegistrationPayment(
      id,
      regId,
      actor,
      dto,
    );
  }

  @Delete(':id/registrations/:regId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Hard-delete a PENDING tournament registration',
  })
  @ApiNoContentResponse({ description: 'Registration cancelled' })
  cancelRegistration(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('regId', new ParseUUIDPipe()) regId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<void> {
    return this.tournamentsService.cancelRegistration(id, regId, actor);
  }
}
