import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ErrorCode } from '../error-codes';

export class ErrorDetailDto {
  @ApiProperty({ example: 'locale' })
  field!: string;

  @ApiProperty({ example: 'isEnum' })
  rule!: string;
}

export class ErrorResponseDto {
  @ApiProperty({ enum: ErrorCode, enumName: 'ErrorCode' })
  code!: ErrorCode;

  @ApiProperty({
    description: 'Only for logs and debugging; the UI translates `code`',
  })
  message!: string;

  @ApiPropertyOptional({ type: [ErrorDetailDto] })
  details?: ErrorDetailDto[];
}
