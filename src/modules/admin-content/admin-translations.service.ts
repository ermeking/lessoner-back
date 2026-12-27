import { Injectable } from '@nestjs/common';
import type {
  Locale,
  TranslationStatus,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import {
  canTransition,
  type TranslationInput,
  validateTranslationInput,
} from './admin-content.rules';
import { invalid, invalidTransition, notFound } from './admin-errors';
import { ContentEntity } from './content-entity';
import {
  toAdminTranslationResponse,
  type AdminTranslationResponseDto,
} from './dto/admin-content-response.dto';
import {
  createTranslationStores,
  type TranslationStore,
} from './translation-stores';

@Injectable()
export class AdminTranslationsService {
  private readonly stores: Record<ContentEntity, TranslationStore>;

  constructor(prisma: PrismaService) {
    this.stores = createTranslationStores(prisma);
  }

  async get(
    entity: ContentEntity,
    id: string,
    locale: Locale,
  ): Promise<AdminTranslationResponseDto> {
    // No translation in this language yet is a normal state of a draft: 404, the tree shows what exists.
    const row = await this.stores[entity].find(id, locale);
    if (!row) throw notFound();
    return toAdminTranslationResponse(row);
  }

  async upsert(
    entity: ContentEntity,
    id: string,
    locale: Locale,
    input: TranslationInput,
  ): Promise<AdminTranslationResponseDto> {
    const store = this.stores[entity];
    if (!(await store.entityExists(id))) throw notFound();

    const violations = validateTranslationInput(entity, input);
    if (violations.length > 0) throw invalid(...violations);

    return toAdminTranslationResponse(await store.upsert(id, locale, input));
  }

  async setStatus(
    entity: ContentEntity,
    id: string,
    locale: Locale,
    to: TranslationStatus,
  ): Promise<AdminTranslationResponseDto> {
    const store = this.stores[entity];
    const current = await store.find(id, locale);
    if (!current) throw notFound();

    if (!canTransition(current.status, to)) throw invalidTransition();

    // The status may have been changed by another editor since we read it: move only from what we saw.
    if (!(await store.transition(id, locale, current.status, to))) {
      throw invalidTransition();
    }

    const updated = await store.find(id, locale);
    if (!updated) throw notFound();
    return toAdminTranslationResponse(updated);
  }
}
