import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  buildPaginatedResponse,
  getPaginationOffset,
} from '../common/dto/pagination.dto';
import { CreateSponsorDto } from './dto/create-sponsor.dto';
import { ListSponsorsQueryDto } from './dto/list-sponsors-query.dto';
import {
  PaginatedSponsorsResponseDto,
  SponsorResponseDto,
} from './dto/sponsor-response.dto';
import { UpdateSponsorDto } from './dto/update-sponsor.dto';
import { SponsorRow, SponsorsRepository } from './sponsors.repository';

@Injectable()
export class SponsorsService {
  constructor(private readonly sponsorsRepository: SponsorsRepository) {}

  async listSponsors(
    query: ListSponsorsQueryDto,
  ): Promise<PaginatedSponsorsResponseDto> {
    const { rows, total } = await this.sponsorsRepository.findManyPaginated({
      search: query.search,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      skip: getPaginationOffset(query.page, query.limit),
      take: query.limit,
    });

    return buildPaginatedResponse(
      rows.map(row => this.toResponse(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async getSponsorById(sponsorId: string): Promise<SponsorResponseDto> {
    const sponsor = await this.sponsorsRepository.findById(sponsorId);
    if (!sponsor) {
      throw new NotFoundException('Sponsor not found');
    }
    return this.toResponse(sponsor);
  }

  async createSponsor(dto: CreateSponsorDto): Promise<SponsorResponseDto> {
    const created = await this.sponsorsRepository.createSponsor({
      sponsor_name: dto.sponsorName,
      website_url: dto.websiteUrl ?? null,
      contact_email: dto.contactEmail ?? null,
    });
    return this.toResponse(created);
  }

  async updateSponsor(
    sponsorId: string,
    dto: UpdateSponsorDto,
  ): Promise<SponsorResponseDto> {
    if (
      dto.sponsorName === undefined &&
      dto.websiteUrl === undefined &&
      dto.contactEmail === undefined
    ) {
      throw new BadRequestException(
        'At least one sponsor field must be provided',
      );
    }

    const exists = await this.sponsorsRepository.exists(sponsorId);
    if (!exists) {
      throw new NotFoundException('Sponsor not found');
    }

    const updated = await this.sponsorsRepository.updateSponsor(sponsorId, {
      ...(dto.sponsorName !== undefined
        ? { sponsor_name: dto.sponsorName }
        : {}),
      ...(dto.websiteUrl !== undefined ? { website_url: dto.websiteUrl } : {}),
      ...(dto.contactEmail !== undefined
        ? { contact_email: dto.contactEmail }
        : {}),
    });

    return this.toResponse(updated);
  }

  private toResponse(row: SponsorRow): SponsorResponseDto {
    return {
      sponsorId: row.sponsor_id,
      sponsorName: row.sponsor_name,
      websiteUrl: row.website_url,
      contactEmail: row.contact_email,
      tournamentsSponsoredCount: row._count.tournament_sponsor,
      createdAt: row.created_at,
    };
  }
}
