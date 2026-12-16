import { BadRequestException, NotFoundException } from '@nestjs/common';
import { table_status, table_type } from '../../generated/prisma/client';
import type {
  BilliardTableRow,
  ClubDetailRow,
  ClubsRepository,
} from './clubs.repository';
import { ClubsService } from './clubs.service';

const CLUB_ID = '11111111-1111-4111-8111-111111111111';
const TABLE_ID = '22222222-2222-4222-8222-222222222222';

function makeTable(
  overrides: Partial<BilliardTableRow> = {},
): BilliardTableRow {
  return {
    table_id: TABLE_ID,
    club_id: CLUB_ID,
    table_number: 1,
    table_type: table_type.PYRAMID_12FT,
    table_status: table_status.AVAILABLE,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeClubDetail(overrides: Partial<ClubDetailRow> = {}): ClubDetailRow {
  return {
    club_id: CLUB_ID,
    club_name: 'Kyiv Pyramid Club',
    city: 'Kyiv',
    address: '12 Khreshchatyk St',
    is_active: true,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    billiard_table: [makeTable()],
    ...overrides,
  };
}

describe('ClubsService', () => {
  let service: ClubsService;
  let repo: jest.Mocked<ClubsRepository>;

  beforeEach(() => {
    repo = {
      findManyPaginated: jest.fn(),
      findByIdWithTables: jest.fn(),
      exists: jest.fn(),
      createClub: jest.fn(),
      updateClub: jest.fn(),
      findTablesByClub: jest.fn(),
      findTableInClub: jest.fn(),
      createTable: jest.fn(),
      updateTable: jest.fn(),
    } as unknown as jest.Mocked<ClubsRepository>;

    service = new ClubsService(repo);
  });

  it('defaults isActive to true when creating a club', async () => {
    repo.createClub.mockResolvedValue(makeClubDetail());

    const res = await service.createClub({
      clubName: 'Kyiv Pyramid Club',
      city: 'Kyiv',
      address: '12 Khreshchatyk St',
    });

    expect(repo.createClub.mock.calls).toEqual([
      [
        {
          club_name: 'Kyiv Pyramid Club',
          city: 'Kyiv',
          address: '12 Khreshchatyk St',
          is_active: true,
        },
      ],
    ]);
    expect(res.tables).toHaveLength(1);
  });

  it('rejects empty club update', async () => {
    await expect(service.updateClub(CLUB_ID, {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('throws NotFoundException when club does not exist', async () => {
    repo.findByIdWithTables.mockResolvedValue(null);

    await expect(service.getClubById(CLUB_ID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('defaults tableStatus to AVAILABLE when creating a table', async () => {
    repo.exists.mockResolvedValue(true);
    repo.createTable.mockResolvedValue(makeTable());

    const res = await service.createClubTable(CLUB_ID, {
      tableNumber: 1,
      tableType: table_type.PYRAMID_12FT,
    });

    expect(repo.createTable.mock.calls).toEqual([
      [
        {
          club_id: CLUB_ID,
          table_number: 1,
          table_type: table_type.PYRAMID_12FT,
          table_status: table_status.AVAILABLE,
        },
      ],
    ]);
    expect(res.tableStatus).toBe(table_status.AVAILABLE);
  });

  it('rejects empty table update and missing table-in-club', async () => {
    await expect(
      service.updateClubTable(CLUB_ID, TABLE_ID, {}),
    ).rejects.toThrow(BadRequestException);

    repo.findTableInClub.mockResolvedValue(null);
    await expect(
      service.updateClubTable(CLUB_ID, TABLE_ID, {
        tableStatus: table_status.MAINTENANCE,
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
