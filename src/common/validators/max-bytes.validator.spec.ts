import { validate } from 'class-validator';
import { MaxBytes } from './max-bytes.validator';

class PasswordSampleDto {
  @MaxBytes(72)
  password!: string;
}

describe('MaxBytes validator', () => {
  it('accepts a 72-byte ASCII password', async () => {
    const dto = new PasswordSampleDto();
    dto.password = 'a'.repeat(72);

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects a 73-byte ASCII password', async () => {
    const dto = new PasswordSampleDto();
    dto.password = 'a'.repeat(73);

    const errors = await validate(dto);
    expect(errors).toHaveLength(1);
    expect(errors[0].constraints?.maxBytes).toContain('72 bytes');
  });

  it('rejects 37 Cyrillic characters (74 UTF-8 bytes despite length < 72)', async () => {
    const dto = new PasswordSampleDto();
    dto.password = 'я'.repeat(37);
    expect(dto.password.length).toBe(37);
    expect(Buffer.byteLength(dto.password, 'utf8')).toBe(74);

    const errors = await validate(dto);
    expect(errors).toHaveLength(1);
    expect(errors[0].constraints?.maxBytes).toContain('72 bytes');
  });
});
