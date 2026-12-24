import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { AcceptTermsResultDto, UserDto } from './dto/auth-response.dto';
import { Controller, Post, Body, Get, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Transform } from 'class-transformer';
import { Equals, IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

class RegisterDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(2)
  name: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  @Matches(/^[A-Za-z0-9]+$/)
  referralCode?: string;

  /** Must be literally `true`. The raw value is kept (implicit conversion would turn "false" into true). */
  @Transform(({ obj }) => obj.acceptTerms)
  @Equals(true, { message: 'You must accept the Terms of Service to create an account' })
  acceptTerms: boolean;
}

class AcceptTermsDto {}

class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  password: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.authService.register(dto, req.ip);
  }

  @Public()
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto.email, dto.password, req.ip);
  }

  @Post('accept-terms')
  @ApiCreatedResponse({ type: AcceptTermsResultDto })
  async acceptTerms(@CurrentUser('sub') userId: string, @Body() _dto: AcceptTermsDto, @Req() req: Request) {
    return this.authService.acceptTerms(userId, req.ip);
  }

  @Get('me')
  @ApiOkResponse({ type: UserDto })
  async me(@CurrentUser('sub') userId: string) {
    return this.authService.validateToken(userId);
  }
}
