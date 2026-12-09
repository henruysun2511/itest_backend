import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Transform } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class QuestionAnswerItemDto {
  @ApiProperty({ example: 1 })
  @IsNotEmpty()
  questionNumber: number;

  @ApiProperty({ example: ['A', 'C'] })
  @Transform(({ value }) => (Array.isArray(value) ? value : [value]))
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  correctAnswer: string[];

  @ApiProperty({ example: 1 })
  @IsNumber()
  @IsNotEmpty()
  @Min(0)
  points: number;

  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  partIndex?: number;
}
