import { Transform, Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsNotEmpty, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export enum AndroidApp {
  Parents = 'parents',
  Teacher = 'teacher',
  InstituteParents = 'institute-parents',
  InstituteTeacher = 'institute-teacher',
}

export class ReleaseAppDto {
  @IsEnum(AndroidApp)
  app: AndroidApp;
}

export class ReleaseVersionDto extends ReleaseAppDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2100000000)
  versionCode: number;
}

export class PublishReleaseDto extends ReleaseVersionDto {
  @Matches(/^\d+(?:\.\d+){1,3}(?:[-+][\w.-]+)?$/)
  @MaxLength(50)
  version: string;

  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  releaseNotes: string;

  @IsIn(['optional', 'mandatory'])
  policy: 'optional' | 'mandatory';
}
