import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { user_role } from '../../generated/prisma/client';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ClubsService } from './clubs.service';
import {
  BilliardTableResponseDto,
  ClubDetailResponseDto,
  PaginatedClubsResponseDto,
} from './dto/club-response.dto';
import { CreateClubDto } from './dto/create-club.dto';
import { CreateTableDto } from './dto/create-table.dto';
import { ListClubsQueryDto } from './dto/list-clubs-query.dto';
import { ListTablesQueryDto } from './dto/list-tables-query.dto';
import { UpdateClubDto } from './dto/update-club.dto';
import { UpdateTableDto } from './dto/update-table.dto';

@ApiTags('Clubs & Tables')
@Controller('clubs')
export class ClubsController {
  constructor(private readonly clubsService: ClubsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'List billiard clubs with filtering and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedClubsResponseDto })
  listClubs(
    @Query() query: ListClubsQueryDto,
  ): Promise<PaginatedClubsResponseDto> {
    return this.clubsService.listClubs(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get club details and its billiard tables' })
  @ApiResponse({ status: 200, type: ClubDetailResponseDto })
  getClubById(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ClubDetailResponseDto> {
    return this.clubsService.getClubById(id);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a billiard club (DIRECTOR/ADMIN)' })
  @ApiResponse({ status: 201, type: ClubDetailResponseDto })
  createClub(@Body() dto: CreateClubDto): Promise<ClubDetailResponseDto> {
    return this.clubsService.createClub(dto);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a billiard club (DIRECTOR/ADMIN)' })
  @ApiResponse({ status: 200, type: ClubDetailResponseDto })
  updateClub(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateClubDto,
  ): Promise<ClubDetailResponseDto> {
    return this.clubsService.updateClub(id, dto);
  }

  @Public()
  @Get(':id/tables')
  @ApiOperation({ summary: 'List billiard tables for a club' })
  @ApiResponse({ status: 200, type: [BilliardTableResponseDto] })
  listClubTables(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ListTablesQueryDto,
  ): Promise<BilliardTableResponseDto[]> {
    return this.clubsService.listClubTables(id, query);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Post(':id/tables')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add a billiard table to a club (DIRECTOR/ADMIN)' })
  @ApiResponse({ status: 201, type: BilliardTableResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Table number already exists in club',
  })
  createClubTable(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateTableDto,
  ): Promise<BilliardTableResponseDto> {
    return this.clubsService.createClubTable(id, dto);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch(':id/tables/:tableId')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update a billiard table within a club (DIRECTOR/ADMIN)',
  })
  @ApiResponse({ status: 200, type: BilliardTableResponseDto })
  updateClubTable(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('tableId', new ParseUUIDPipe()) tableId: string,
    @Body() dto: UpdateTableDto,
  ): Promise<BilliardTableResponseDto> {
    return this.clubsService.updateClubTable(id, tableId, dto);
  }
}
