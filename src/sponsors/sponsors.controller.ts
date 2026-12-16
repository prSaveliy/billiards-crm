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
import { CreateSponsorDto } from './dto/create-sponsor.dto';
import { ListSponsorsQueryDto } from './dto/list-sponsors-query.dto';
import {
  PaginatedSponsorsResponseDto,
  SponsorResponseDto,
} from './dto/sponsor-response.dto';
import { UpdateSponsorDto } from './dto/update-sponsor.dto';
import { SponsorsService } from './sponsors.service';

@ApiTags('Sponsors')
@Controller('sponsors')
export class SponsorsController {
  constructor(private readonly sponsorsService: SponsorsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'List sponsors with search, sorting, and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedSponsorsResponseDto })
  listSponsors(
    @Query() query: ListSponsorsQueryDto,
  ): Promise<PaginatedSponsorsResponseDto> {
    return this.sponsorsService.listSponsors(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get sponsor details' })
  @ApiResponse({ status: 200, type: SponsorResponseDto })
  getSponsorById(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SponsorResponseDto> {
    return this.sponsorsService.getSponsorById(id);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a sponsor (DIRECTOR/ADMIN)' })
  @ApiResponse({ status: 201, type: SponsorResponseDto })
  @ApiResponse({ status: 409, description: 'Sponsor name already exists' })
  createSponsor(@Body() dto: CreateSponsorDto): Promise<SponsorResponseDto> {
    return this.sponsorsService.createSponsor(dto);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a sponsor (DIRECTOR/ADMIN)' })
  @ApiResponse({ status: 200, type: SponsorResponseDto })
  @ApiResponse({ status: 409, description: 'Sponsor name already exists' })
  updateSponsor(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSponsorDto,
  ): Promise<SponsorResponseDto> {
    return this.sponsorsService.updateSponsor(id, dto);
  }
}
