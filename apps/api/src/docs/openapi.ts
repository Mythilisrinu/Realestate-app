import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ZodTypeAny } from 'zod';
import { env } from '../config/env.js';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from '../modules/auth/auth.schema.js';
import {
  createPropertySchema,
  reorderImagesSchema,
  updatePropertySchema,
} from '../modules/properties/property.schema.js';
import { createLeadSchema, updateLeadStatusSchema } from '../modules/leads/lead.schema.js';

/**
 * The OpenAPI document is *derived* from the Zod schemas that validate real
 * traffic, not maintained alongside them.
 *
 * That is the whole point: a hand-written spec drifts the first time someone
 * adds a field. Here, adding `balconies` to `createPropertySchema` changes the
 * validation, the TypeScript type and this document in one edit — they cannot
 * disagree.
 */

function component(schema: ZodTypeAny, name: string): Record<string, unknown> {
  const json = zodToJsonSchema(schema, {
    name,
    target: 'openApi3',
    $refStrategy: 'none',
  }) as { definitions?: Record<string, unknown> };
  return (json.definitions?.[name] ?? json) as Record<string, unknown>;
}

const errorResponse = {
  type: 'object',
  properties: {
    success: { type: 'boolean', example: false },
    error: {
      type: 'object',
      properties: {
        code: { type: 'string', example: 'VALIDATION_ERROR' },
        message: { type: 'string' },
        details: {
          type: 'array',
          items: {
            type: 'object',
            properties: { field: { type: 'string' }, message: { type: 'string' } },
          },
        },
        requestId: { type: 'string', format: 'uuid' },
      },
    },
  },
};

const pageInfo = {
  type: 'object',
  properties: {
    nextCursor: {
      type: 'string',
      nullable: true,
      description: 'Opaque keyset cursor. Pass back as `cursor` for the next page.',
    },
    hasNextPage: { type: 'boolean' },
    limit: { type: 'integer' },
  },
};

const propertySummary = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    slug: { type: 'string' },
    title: { type: 'string' },
    listingType: { type: 'string', enum: ['SALE', 'RENT'] },
    propertyType: {
      type: 'string',
      enum: ['APARTMENT', 'INDEPENDENT_HOUSE', 'VILLA', 'PLOT', 'OFFICE', 'SHOP', 'PG'],
    },
    price: { type: 'number' },
    bedrooms: { type: 'integer' },
    bathrooms: { type: 'integer' },
    areaSqft: { type: 'integer' },
    furnishing: { type: 'string', enum: ['UNFURNISHED', 'SEMI_FURNISHED', 'FULLY_FURNISHED'] },
    isVerified: { type: 'boolean' },
    city: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        name: { type: 'string' },
        slug: { type: 'string' },
      },
    },
    locality: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'integer' }, name: { type: 'string' } },
    },
    coverImage: {
      type: 'object',
      nullable: true,
      properties: {
        url: { type: 'string' },
        thumbnailUrl: { type: 'string' },
        altText: { type: 'string', nullable: true },
      },
    },
    publishedAt: { type: 'string', format: 'date-time', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

function envelope(dataSchema: unknown, meta?: unknown): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: true },
      data: dataSchema,
      ...(meta ? { meta } : {}),
    },
  };
}

function jsonBody(schemaRef: string): Record<string, unknown> {
  return {
    required: true,
    content: { 'application/json': { schema: { $ref: `#/components/schemas/${schemaRef}` } } },
  };
}

function jsonResponse(description: string, schema: unknown): Record<string, unknown> {
  return { description, content: { 'application/json': { schema } } };
}

const ERRORS = {
  400: jsonResponse('Malformed request', { $ref: '#/components/schemas/Error' }),
  401: jsonResponse('Authentication required or token invalid', {
    $ref: '#/components/schemas/Error',
  }),
  403: jsonResponse('Authenticated but not permitted', { $ref: '#/components/schemas/Error' }),
  404: jsonResponse('Resource not found', { $ref: '#/components/schemas/Error' }),
  409: jsonResponse('Conflicts with current state', { $ref: '#/components/schemas/Error' }),
  422: jsonResponse('Validation failed', { $ref: '#/components/schemas/Error' }),
  429: jsonResponse('Rate limit exceeded', { $ref: '#/components/schemas/Error' }),
};

const searchParameters = [
  {
    name: 'q',
    in: 'query',
    schema: { type: 'string' },
    description: 'Full-text query over title and description.',
  },
  {
    name: 'city',
    in: 'query',
    schema: { type: 'string' },
    description: 'City slug, e.g. `bengaluru`.',
  },
  { name: 'localityId', in: 'query', schema: { type: 'integer' } },
  { name: 'listingType', in: 'query', schema: { type: 'string', enum: ['SALE', 'RENT'] } },
  {
    name: 'propertyType',
    in: 'query',
    schema: { type: 'string' },
    description: 'Comma-separated, e.g. `APARTMENT,VILLA`.',
  },
  { name: 'furnishing', in: 'query', schema: { type: 'string' }, description: 'Comma-separated.' },
  {
    name: 'amenities',
    in: 'query',
    schema: { type: 'string' },
    description: 'Comma-separated; ALL must match.',
  },
  { name: 'minPrice', in: 'query', schema: { type: 'number' } },
  { name: 'maxPrice', in: 'query', schema: { type: 'number' } },
  {
    name: 'bedrooms',
    in: 'query',
    schema: { type: 'integer' },
    description: 'Interpreted as "N or more".',
  },
  { name: 'minBathrooms', in: 'query', schema: { type: 'integer' } },
  { name: 'minArea', in: 'query', schema: { type: 'integer' } },
  { name: 'maxArea', in: 'query', schema: { type: 'integer' } },
  { name: 'verifiedOnly', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
  {
    name: 'sort',
    in: 'query',
    schema: {
      type: 'string',
      enum: ['newest', 'price_asc', 'price_desc', 'relevance'],
      default: 'newest',
    },
  },
  { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 24 } },
  {
    name: 'cursor',
    in: 'query',
    schema: { type: 'string' },
    description: 'Keyset cursor from a previous `pageInfo.nextCursor`.',
  },
  {
    name: 'withTotal',
    in: 'query',
    schema: { type: 'string', enum: ['true', 'false'], default: 'false' },
    description: 'Include a capped result count (stops at 10,000).',
  },
];

export function buildOpenApiDocument(): Record<string, unknown> {
  return {
    openapi: '3.0.3',
    info: {
      title: 'EstateHub API',
      version: '1.0.0',
      description: [
        'Real-estate listing platform API.',
        '',
        '### Authentication',
        'Short-lived JWT access tokens (`Authorization: Bearer <token>`) paired with a rotating,',
        'opaque refresh token delivered in an httpOnly cookie scoped to `/api/v1/auth`.',
        'Call `POST /auth/refresh` with that cookie to obtain a new access token; refresh tokens',
        'rotate on every use and reuse of a consumed token revokes the entire session family.',
        '',
        '### Pagination',
        'List endpoints use keyset (cursor) pagination rather than OFFSET, so page 2,000 costs',
        'the same as page 1 at 50,000+ records. Pass `pageInfo.nextCursor` back as `cursor`.',
        '',
        '### Errors',
        'Every failure returns `{ success: false, error: { code, message, details?, requestId } }`.',
      ].join('\n'),
      contact: { name: 'EstateHub Engineering' },
      license: { name: 'MIT' },
    },
    servers: [{ url: `http://localhost:${env.PORT}/api/v1`, description: 'Local development' }],
    tags: [
      { name: 'Auth', description: 'Registration, login, session lifecycle' },
      { name: 'Properties', description: 'Listing CRUD, search, similar properties' },
      { name: 'Images', description: 'Property photo management' },
      { name: 'Leads', description: 'Buyer inquiries to property owners' },
      { name: 'System', description: 'Health and readiness probes' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      schemas: {
        Error: errorResponse,
        PageInfo: pageInfo,
        PropertySummary: propertySummary,
        RegisterRequest: component(registerSchema, 'RegisterRequest'),
        LoginRequest: component(loginSchema, 'LoginRequest'),
        UpdateProfileRequest: component(updateProfileSchema, 'UpdateProfileRequest'),
        ChangePasswordRequest: component(changePasswordSchema, 'ChangePasswordRequest'),
        CreatePropertyRequest: component(createPropertySchema, 'CreatePropertyRequest'),
        UpdatePropertyRequest: component(updatePropertySchema, 'UpdatePropertyRequest'),
        ReorderImagesRequest: component(reorderImagesSchema, 'ReorderImagesRequest'),
        CreateLeadRequest: component(createLeadSchema, 'CreateLeadRequest'),
        UpdateLeadStatusRequest: component(updateLeadStatusSchema, 'UpdateLeadStatusRequest'),
      },
    },
    paths: {
      '/auth/register': {
        post: {
          tags: ['Auth'],
          summary: 'Create an account and start a session',
          description:
            'Returns an access token in the body and sets the refresh-token cookie. ' +
            'Rate limited to protect against automated signup.',
          requestBody: jsonBody('RegisterRequest'),
          responses: {
            201: jsonResponse(
              'Account created',
              envelope({
                type: 'object',
                properties: {
                  user: { type: 'object' },
                  accessToken: { type: 'string' },
                  expiresIn: {
                    type: 'integer',
                    description: 'Seconds until the access token expires.',
                  },
                },
              }),
            ),
            409: ERRORS[409],
            422: ERRORS[422],
            429: ERRORS[429],
          },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Exchange credentials for an access token',
          requestBody: jsonBody('LoginRequest'),
          responses: {
            200: jsonResponse('Signed in', envelope({ type: 'object' })),
            401: ERRORS[401],
            429: ERRORS[429],
          },
        },
      },
      '/auth/refresh': {
        post: {
          tags: ['Auth'],
          summary: 'Rotate the refresh token and mint a new access token',
          description:
            'Requires the httpOnly refresh cookie. The presented token is consumed and replaced; ' +
            'presenting an already-consumed token revokes the whole session family.',
          responses: {
            200: jsonResponse('Rotated', envelope({ type: 'object' })),
            401: ERRORS[401],
          },
        },
      },
      '/auth/logout': {
        post: {
          tags: ['Auth'],
          summary: 'Revoke the current refresh token',
          responses: { 204: { description: 'Signed out' } },
        },
      },
      '/auth/logout-all': {
        post: {
          tags: ['Auth'],
          summary: 'Revoke every session for the current user',
          security: [{ bearerAuth: [] }],
          responses: {
            200: jsonResponse('Revoked', envelope({ type: 'object' })),
            401: ERRORS[401],
          },
        },
      },
      '/auth/me': {
        get: {
          tags: ['Auth'],
          summary: 'Current user profile',
          security: [{ bearerAuth: [] }],
          responses: {
            200: jsonResponse('Profile', envelope({ type: 'object' })),
            401: ERRORS[401],
          },
        },
        patch: {
          tags: ['Auth'],
          summary: 'Update the current user profile',
          security: [{ bearerAuth: [] }],
          requestBody: jsonBody('UpdateProfileRequest'),
          responses: {
            200: jsonResponse('Updated', envelope({ type: 'object' })),
            401: ERRORS[401],
          },
        },
      },
      '/auth/change-password': {
        post: {
          tags: ['Auth'],
          summary: 'Change password and revoke all sessions',
          security: [{ bearerAuth: [] }],
          requestBody: jsonBody('ChangePasswordRequest'),
          responses: { 204: { description: 'Changed' }, 401: ERRORS[401], 422: ERRORS[422] },
        },
      },

      '/properties': {
        get: {
          tags: ['Properties'],
          summary: 'Search and filter listings',
          description:
            'Keyset-paginated. Every filter is optional and index-backed; see the README for the ' +
            'index strategy behind each one.',
          parameters: searchParameters,
          responses: {
            200: jsonResponse(
              'Matching listings',
              envelope(
                { type: 'array', items: { $ref: '#/components/schemas/PropertySummary' } },
                {
                  type: 'object',
                  properties: {
                    pageInfo: { $ref: '#/components/schemas/PageInfo' },
                    total: {
                      type: 'object',
                      properties: {
                        value: { type: 'integer' },
                        capped: {
                          type: 'boolean',
                          description: 'True when the count stopped at the 10,000 cap.',
                        },
                      },
                    },
                  },
                },
              ),
            ),
            422: ERRORS[422],
          },
        },
        post: {
          tags: ['Properties'],
          summary: 'Create a listing',
          security: [{ bearerAuth: [] }],
          requestBody: jsonBody('CreatePropertyRequest'),
          responses: {
            201: jsonResponse('Created', envelope({ type: 'object' })),
            401: ERRORS[401],
            422: ERRORS[422],
          },
        },
      },
      '/properties/cities': {
        get: {
          tags: ['Properties'],
          summary: 'Cities with live listing counts',
          description: 'Served from a materialised view; refreshed periodically.',
          responses: {
            200: jsonResponse('Cities', envelope({ type: 'array', items: { type: 'object' } })),
          },
        },
      },
      '/properties/suggest': {
        get: {
          tags: ['Properties'],
          summary: 'Autocomplete for cities and localities',
          parameters: [
            { name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 2 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 10, default: 8 } },
          ],
          responses: {
            200: jsonResponse(
              'Suggestions',
              envelope({ type: 'array', items: { type: 'object' } }),
            ),
          },
        },
      },
      '/properties/sitemap': {
        get: {
          tags: ['Properties'],
          summary: 'Published slugs for sitemap generation',
          parameters: [
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', maximum: 5000, default: 1000 },
            },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
          ],
          responses: {
            200: jsonResponse('Slugs', envelope({ type: 'array', items: { type: 'object' } })),
          },
        },
      },
      '/properties/mine': {
        get: {
          tags: ['Properties'],
          summary: 'Listings owned by the current user (any status)',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            200: jsonResponse('Listings', envelope({ type: 'array' })),
            401: ERRORS[401],
          },
        },
      },
      '/properties/mine/{id}': {
        get: {
          tags: ['Properties'],
          summary: "Fetch one of the current user's listings by id (for editing)",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: {
            200: jsonResponse('Listing', envelope({ type: 'object' })),
            403: ERRORS[403],
            404: ERRORS[404],
          },
        },
      },
      '/properties/{slug}': {
        get: {
          tags: ['Properties'],
          summary: 'Property detail by slug',
          description:
            'Public. Sending a bearer token additionally reveals owner-only fields and allows ' +
            'the owner to preview an unpublished listing.',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            200: jsonResponse('Listing', envelope({ type: 'object' })),
            404: ERRORS[404],
          },
        },
      },
      '/properties/{slug}/similar': {
        get: {
          tags: ['Properties'],
          summary: 'Similar-property recommendations',
          description:
            'Weighted similarity over an index-restricted candidate set (same city and listing ' +
            'type, ±1 bedroom, ±40% price), cached for five minutes.',
          parameters: [
            { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 12, default: 6 } },
          ],
          responses: {
            200: jsonResponse('Similar listings', envelope({ type: 'array' })),
            404: ERRORS[404],
          },
        },
      },
      '/properties/{id}': {
        patch: {
          tags: ['Properties'],
          summary: 'Update a listing you own',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          requestBody: jsonBody('UpdatePropertyRequest'),
          responses: {
            200: jsonResponse('Updated', envelope({ type: 'object' })),
            403: ERRORS[403],
            404: ERRORS[404],
            422: ERRORS[422],
          },
        },
        delete: {
          tags: ['Properties'],
          summary: 'Remove a listing you own',
          description:
            'Soft delete: the listing is archived, disappearing from all public reads while ' +
            'preserving its inquiry history.',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: { 204: { description: 'Archived' }, 403: ERRORS[403], 404: ERRORS[404] },
        },
      },
      '/properties/{id}/images': {
        post: {
          tags: ['Images'],
          summary: 'Upload property photos',
          description:
            'Multipart. Each file is re-encoded to WebP and a 400px thumbnail is derived; EXIF ' +
            'is stripped in the process.',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  properties: {
                    images: { type: 'array', items: { type: 'string', format: 'binary' } },
                  },
                },
              },
            },
          },
          responses: {
            201: jsonResponse('Uploaded', envelope({ type: 'array' })),
            403: ERRORS[403],
            409: ERRORS[409],
            429: ERRORS[429],
          },
        },
      },
      '/properties/{id}/images/order': {
        patch: {
          tags: ['Images'],
          summary: 'Reorder the gallery',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          requestBody: jsonBody('ReorderImagesRequest'),
          responses: {
            200: jsonResponse('Reordered', envelope({ type: 'array' })),
            400: ERRORS[400],
          },
        },
      },
      '/properties/{id}/images/{imageId}': {
        delete: {
          tags: ['Images'],
          summary: 'Delete a photo',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            {
              name: 'imageId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { 204: { description: 'Deleted' }, 403: ERRORS[403], 404: ERRORS[404] },
        },
      },

      '/leads': {
        post: {
          tags: ['Leads'],
          summary: 'Send an inquiry to a property owner',
          description:
            'Protected by five layers: authentication, schema validation, a honeypot field, ' +
            'per-user rate limiting and a 24-hour quota. A UNIQUE (property_id, sender_id) index ' +
            'makes duplicate inquiries impossible even under concurrent submission — the second ' +
            'attempt returns 409 DUPLICATE_INQUIRY.',
          security: [{ bearerAuth: [] }],
          requestBody: jsonBody('CreateLeadRequest'),
          responses: {
            201: jsonResponse('Inquiry sent', envelope({ type: 'object' })),
            403: ERRORS[403],
            404: ERRORS[404],
            409: jsonResponse('Duplicate inquiry for this property', {
              $ref: '#/components/schemas/Error',
            }),
            429: ERRORS[429],
          },
        },
        get: {
          tags: ['Leads'],
          summary: 'List inquiries received or sent',
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: 'role',
              in: 'query',
              schema: { type: 'string', enum: ['received', 'sent'], default: 'received' },
            },
            {
              name: 'status',
              in: 'query',
              schema: { type: 'string', enum: ['NEW', 'CONTACTED', 'CLOSED', 'SPAM'] },
            },
            { name: 'propertyId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            200: jsonResponse('Inquiries', envelope({ type: 'array' })),
            401: ERRORS[401],
          },
        },
      },
      '/leads/summary': {
        get: {
          tags: ['Leads'],
          summary: 'Counts by status for the owner dashboard',
          security: [{ bearerAuth: [] }],
          responses: {
            200: jsonResponse('Summary', envelope({ type: 'object' })),
            401: ERRORS[401],
          },
        },
      },
      '/leads/{id}/status': {
        patch: {
          tags: ['Leads'],
          summary: 'Update the status of an inquiry you received',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          requestBody: jsonBody('UpdateLeadStatusRequest'),
          responses: {
            200: jsonResponse('Updated', envelope({ type: 'object' })),
            404: ERRORS[404],
          },
        },
      },

      '/health': {
        get: {
          tags: ['System'],
          summary: 'Readiness probe (verifies database connectivity)',
          responses: {
            200: jsonResponse('Healthy', { type: 'object' }),
            503: jsonResponse('Dependency unavailable', { type: 'object' }),
          },
        },
      },
    },
  };
}
