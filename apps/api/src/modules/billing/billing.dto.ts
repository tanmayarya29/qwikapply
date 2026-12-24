import { IsIn } from 'class-validator';

export class CheckoutDto {
  @IsIn(['pro', 'team'])
  plan: 'pro' | 'team';
}
