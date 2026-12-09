import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AppConfig } from 'common/constants';

import { RoleRepository } from '../repositories/role.repository';
import { CreateRoleDto, UpdateRoleDto } from '../dtos';

type RoleAccountCounter = { countAccountsByRoleId(roleId: string): Promise<number> };
type RoleWithAccountCount = { roleId: string; roleName: string; _count?: { accounts: number } };

@Injectable()
export class RoleService {
  constructor(
    private readonly roleRepo: RoleRepository,
    @Optional() private readonly accountRepo?: RoleAccountCounter
  ) {}

  async create(roleDto: CreateRoleDto) {
    return await this.roleRepo.create(roleDto);
  }

  async updateById(roleId: string, roleDto: UpdateRoleDto) {
    if (roleDto.roleName) {
      const role = (await this.getRoleByIdOrThrow(roleId)) as RoleWithAccountCount;
      if (this.isSystemRole(role.roleName) || (await this.getAccountCount(role)) > 0) {
        throw new BadRequestException('Không thể đổi tên vai trò hệ thống hoặc vai trò đang được sử dụng');
      }
    }
    return await this.roleRepo.updateById(roleId, roleDto);
  }

  async softDelete(roleId: string) {
    const role = (await this.getRoleByIdOrThrow(roleId)) as RoleWithAccountCount;
    if (this.isSystemRole(role.roleName)) {
      throw new BadRequestException('Không thể xóa vai trò hệ thống');
    }
    if ((await this.getAccountCount(role)) > 0) {
      throw new BadRequestException('Không thể xóa vai trò đang được sử dụng');
    }
    return await this.roleRepo.softDelete(roleId);
  }

  private isSystemRole(roleName: string) {
    return new Set<string>([AppConfig.ROLE.ADMIN, AppConfig.ROLE.TEACHER, AppConfig.ROLE.STUDENT]).has(roleName);
  }

  private async getAccountCount(role: RoleWithAccountCount) {
    if (typeof role._count?.accounts === 'number') return role._count.accounts;
    return this.accountRepo?.countAccountsByRoleId
      ? this.accountRepo.countAccountsByRoleId(role.roleId)
      : 0;
  }

  async findAll() {
    return await this.roleRepo.findAll();
  }

  async getRoleIdByNameOrThrow(roleName: string) {
    const roleId = await this.roleRepo.findRoleIdByName(roleName);
    if (!roleId) {
      throw new NotFoundException(`Quyền ${roleName} không tồn tại`);
    }
    return roleId;
  }

  async findRoleIdByName(roleName: string) {
    return await this.roleRepo.findRoleIdByName(roleName);
  }

  async getRoleNameByRoleId(roleId: string) {
    return await this.roleRepo.findRoleNameByRoleId(roleId);
  }

  async getRoleByIdOrThrow(roleId: string) {
    const role = await this.roleRepo.findById(roleId);
    if (!role) throw new NotFoundException('Quyền không tồn tại');
    return role;
  }
}
