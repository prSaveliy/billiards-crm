import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpdateSponsorDto {
  @ApiPropertyOptional({ example: 'Aramith Official', maxLength: 150 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  sponsorName?: string;

  @ApiPropertyOptional({
    nullable: true,
    example: 'https://aramith.example.com',
    maxLength: 255,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsUrl({ require_protocol: true })
  @MaxLength(255)
  websiteUrl?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 'partners@aramith.example.com',
    maxLength: 320,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(320)
  contactEmail?: string | null;
}
