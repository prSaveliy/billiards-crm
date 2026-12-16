import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  buildPaginatedResponse,
  getPaginationOffset,
  PaginationQueryDto,
} from './pagination.dto';

describe('PaginationQueryDto & helpers', () => {
  it('applies defaults when omitted', async () => {
    const dto = plainToInstance(PaginationQueryDto, {});
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
    expect(dto.sortOrder).toBe('desc');
  });

  it('transforms string query params to integers', async () => {
    const dto = plainToInstance(PaginationQueryDto, {
      page: '3',
      limit: '50',
      sortOrder: 'asc',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(3);
    expect(dto.limit).toBe(50);
    expect(dto.sortOrder).toBe('asc');
  });

  it('rejects out-of-range page, limit, and invalid sortOrder', async () => {
    const dto = plainToInstance(PaginationQueryDto, {
      page: '0',
      limit: '101',
      sortOrder: 'random',
    });
    const errors = await validate(dto);
    expect(errors.map(e => e.property).sort()).toEqual([
      'limit',
      'page',
      'sortOrder',
    ]);
  });

  it('computes offset and paginated metadata', () => {
    expect(getPaginationOffset(1, 20)).toBe(0);
    expect(getPaginationOffset(3, 15)).toBe(30);

    expect(buildPaginatedResponse(['a', 'b'], 42, 1, 20)).toEqual({
      data: ['a', 'b'],
      meta: { total: 42, page: 1, limit: 20, totalPages: 3 },
    });

    expect(buildPaginatedResponse([], 0, 1, 20)).toEqual({
      data: [],
      meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
    });
  });
});
