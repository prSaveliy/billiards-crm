import { ApiProperty } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../common/dto/pagination.dto';

export class SponsorResponseDto {
  @ApiProperty({ format: 'uuid' })
  sponsorId!: string;

  @ApiProperty({ example: 'Aramith Ukraine' })
  sponsorName!: string;

  @ApiProperty({ nullable: true, example: 'https://aramith.example.com' })
  websiteUrl!: string | null;

  @ApiProperty({ nullable: true, example: 'partners@aramith.example.com' })
  contactEmail!: string | null;

  @ApiProperty({ example: 3 })
  tournamentsSponsoredCount!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class PaginatedSponsorsResponseDto {
  @ApiProperty({ type: [SponsorResponseDto] })
  data!: SponsorResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
