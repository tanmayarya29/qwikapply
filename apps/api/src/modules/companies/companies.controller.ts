import { Controller, Get, Post, Put, Param, Body, Delete, Patch, HttpCode } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { BulkDeleteCompaniesDto, CreateCompanyDto, SetAtsDto, UpdateCompanyDto } from './dto/company.dto';

/**
 * Companies are global reference data: any authenticated user can read them,
 * only admins can change them.
 */
@Controller('companies')
export class CompaniesController {
  constructor(private readonly companiesService: CompaniesService) {}

  @Get()
  async getCompanies() {
    return this.companiesService.getAllCompanies();
  }

  @Get(':id')
  async getCompany(@Param('id') id: string) {
    return this.companiesService.getCompany(id);
  }

  @Roles('admin')
  @Post()
  async addCompany(@Body() body: CreateCompanyDto) {
    return this.companiesService.createCompany(body);
  }

  @Roles('admin')
  @Post('bulk-delete')
  async bulkDeleteCompanies(@Body() body: BulkDeleteCompaniesDto) {
    return this.companiesService.bulkDeleteCompanies(body.ids);
  }

  @Roles('admin')
  @Delete(':id')
  async deleteCompany(@Param('id') id: string) {
    return this.companiesService.deleteCompany(id);
  }

  @Roles('admin')
  @Patch(':id')
  async updateCompany(@Param('id') id: string, @Body() body: UpdateCompanyDto) {
    return this.companiesService.updateCompany(id, body);
  }

  @Roles('admin')
  @Put(':id/ats')
  async setAts(@Param('id') id: string, @Body() body: SetAtsDto) {
    return this.companiesService.setAts(id, body.atsProvider, body.atsBoardToken);
  }

  @Roles('admin')
  @Post(':id/ats/detect')
  @HttpCode(200)
  async detectAts(@Param('id') id: string) {
    return this.companiesService.detectAts(id);
  }
}
