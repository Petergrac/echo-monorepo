import { IsDefined, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { EditSpecDto } from './edit-spec.dto';

export class PatchMediaEditDto {
  @ApiProperty({
    description:
      'The edit to apply, or null to clear an existing edit and restore the original',
    type: EditSpecDto,
    nullable: true,
  })
  @IsDefined()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => EditSpecDto)
  editSpec: EditSpecDto | null;
}
