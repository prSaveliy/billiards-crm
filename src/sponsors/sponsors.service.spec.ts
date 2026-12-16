import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { SponsorRow, SponsorsRepository } from './sponsors.repository';
import { SponsorsService } from './sponsors.service';

const SPONSOR_ID = '11111111-1111-4111-8111-111111111111';

function makeSponsor(overrides: Partial<SponsorRow> = {}): SponsorRow {
  return {
    sponsor_id: SPONSOR_ID,
    sponsor_name: 'Aramith Ukraine',
    website_url: 'https://aramith.example.com',
    contact_email: 'partners@aramith.example.com',
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    _count: { tournament_sponsor: 2 },
    ...overrides,
  };
}

describe('SponsorsService', () => {
  let service: SponsorsService;
  let repo: jest.Mocked<SponsorsRepository>;

  beforeEach(() => {
    repo = {
      findManyPaginated: jest.fn(),
      findById: jest.fn(),
      exists: jest.fn(),
      createSponsor: jest.fn(),
      updateSponsor: jest.fn(),
    } as unknown as jest.Mocked<SponsorsRepository>;

    service = new SponsorsService(repo);
  });

  it('creates sponsor and maps response DTO', async () => {
    repo.createSponsor.mockResolvedValue(makeSponsor());

    const res = await service.createSponsor({
      sponsorName: 'Aramith Ukraine',
      websiteUrl: 'https://aramith.example.com',
      contactEmail: 'partners@aramith.example.com',
    });

    expect(res).toEqual({
      sponsorId: SPONSOR_ID,
      sponsorName: 'Aramith Ukraine',
      websiteUrl: 'https://aramith.example.com',
      contactEmail: 'partners@aramith.example.com',
      tournamentsSponsoredCount: 2,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  it('rejects empty update payload', async () => {
    await expect(service.updateSponsor(SPONSOR_ID, {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('throws NotFoundException when sponsor does not exist', async () => {
    repo.findById.mockResolvedValue(null);

    await expect(service.getSponsorById(SPONSOR_ID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('allows clearing nullable websiteUrl and contactEmail with null', async () => {
    repo.exists.mockResolvedValue(true);
    repo.updateSponsor.mockResolvedValue(
      makeSponsor({ website_url: null, contact_email: null }),
    );

    const res = await service.updateSponsor(SPONSOR_ID, {
      websiteUrl: null,
      contactEmail: null,
    });

    expect(repo.updateSponsor.mock.calls).toEqual([
      [SPONSOR_ID, { website_url: null, contact_email: null }],
    ]);
    expect(res.websiteUrl).toBeNull();
    expect(res.contactEmail).toBeNull();
  });
});
