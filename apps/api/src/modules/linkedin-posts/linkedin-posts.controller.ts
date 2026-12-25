import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PostReadingDto, ReadPostDto, SavedPostDto, SavePostDto } from './dto/linkedin-posts.dto';
import { LinkedInPostsService } from './linkedin-posts.service';

@Controller('linkedin/posts')
export class LinkedInPostsController {
  constructor(private readonly posts: LinkedInPostsService) {}

  /** Finds the role, the company and any hiring address in a pasted post. Saves nothing. */
  @Post('read')
  @HttpCode(200)
  @ApiOkResponse({ type: PostReadingDto })
  read(@Body() body: ReadPostDto) {
    return this.posts.read(body.text);
  }

  /** Saves the post as one of the user's jobs and writes the messages for it. */
  @Post()
  @HttpCode(200)
  @ApiOkResponse({ type: SavedPostDto })
  save(@CurrentUser('sub') userId: string, @Body() body: SavePostDto) {
    return this.posts.save(userId, body);
  }
}
