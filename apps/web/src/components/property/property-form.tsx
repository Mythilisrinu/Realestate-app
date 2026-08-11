'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input, Select, Textarea } from '@/components/ui';
import { AMENITIES, FURNISHINGS, LISTING_TYPES, PROPERTY_TYPES } from '@/lib/constants';
import { api } from '@/lib/api-client';
import { isApiError, toUserMessage } from '@/lib/api-error';
import type { City, PropertyDetail } from '@/lib/types';
import { ImageUploader } from './image-uploader';

/**
 * Create/edit form for a listing.
 *
 * Client-side validation here is a UX layer only — the API re-validates every
 * field with the same rules, and its per-field errors are bound back onto the
 * inputs via `fieldErrors`. Duplicating the rules in the browser buys instant
 * feedback; trusting them would be the mistake.
 *
 * The create flow is deliberately two-phase: save the listing, then upload
 * photos against the returned id. Images belong to a property, so there is no
 * meaningful "orphan upload" state to clean up if the user abandons the form.
 */
export function PropertyForm({ cities, existing }: { cities: City[]; existing?: PropertyDetail }) {
  const router = useRouter();
  const isEdit = Boolean(existing);

  const [form, setForm] = useState({
    title: existing?.title ?? '',
    description: existing?.description ?? '',
    listingType: existing?.listingType ?? 'SALE',
    propertyType: existing?.propertyType ?? 'APARTMENT',
    furnishing: existing?.furnishing ?? 'UNFURNISHED',
    price: existing ? String(existing.price) : '',
    deposit: existing?.deposit ? String(existing.deposit) : '',
    maintenanceMonthly: existing?.maintenanceMonthly ? String(existing.maintenanceMonthly) : '',
    bedrooms: String(existing?.bedrooms ?? 2),
    bathrooms: String(existing?.bathrooms ?? 2),
    balconies: String(existing?.balconies ?? 0),
    areaSqft: existing ? String(existing.areaSqft) : '',
    carpetAreaSqft: existing?.carpetAreaSqft ? String(existing.carpetAreaSqft) : '',
    floorNumber: existing?.floorNumber != null ? String(existing.floorNumber) : '',
    totalFloors: existing?.totalFloors != null ? String(existing.totalFloors) : '',
    ageYears: existing?.ageYears != null ? String(existing.ageYears) : '',
    cityId: String(existing?.city.id ?? cities[0]?.id ?? ''),
    addressLine: existing?.addressLine ?? '',
    pincode: existing?.pincode ?? '',
    isNegotiable: existing?.isNegotiable ?? false,
    status: existing?.status ?? 'PUBLISHED',
  });

  const [amenities, setAmenities] = useState<string[]>(existing?.amenities ?? []);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const isPlot = form.propertyType === 'PLOT';
  const isRent = form.listingType === 'RENT';

  /** Empty string means "not provided", which the API expects as absent/null. */
  const numeric = (value: string): number | undefined =>
    value.trim() === '' ? undefined : Number(value);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    const payload: Record<string, unknown> = {
      title: form.title.trim(),
      description: form.description.trim(),
      listingType: form.listingType,
      propertyType: form.propertyType,
      furnishing: isPlot ? 'UNFURNISHED' : form.furnishing,
      price: numeric(form.price),
      bedrooms: isPlot ? 0 : (numeric(form.bedrooms) ?? 0),
      bathrooms: isPlot ? 0 : (numeric(form.bathrooms) ?? 0),
      balconies: isPlot ? 0 : (numeric(form.balconies) ?? 0),
      areaSqft: numeric(form.areaSqft),
      cityId: numeric(form.cityId),
      amenities,
      isNegotiable: form.isNegotiable,
      status: form.status,
      // Deposits only apply to rentals; sending one on a sale is a 422.
      deposit: isRent ? (numeric(form.deposit) ?? null) : null,
      maintenanceMonthly: numeric(form.maintenanceMonthly) ?? null,
      carpetAreaSqft: isPlot ? null : (numeric(form.carpetAreaSqft) ?? null),
      floorNumber: isPlot ? null : (numeric(form.floorNumber) ?? null),
      totalFloors: isPlot ? null : (numeric(form.totalFloors) ?? null),
      ageYears: isPlot ? null : (numeric(form.ageYears) ?? null),
      addressLine: form.addressLine.trim() || null,
      pincode: form.pincode.trim() || null,
    };

    try {
      const saved = existing
        ? await api.updateProperty(existing.id, payload)
        : await api.createProperty(payload);

      if (pendingFiles.length > 0) {
        await api.uploadImages(saved.id, pendingFiles);
      }

      router.push('/dashboard');
      router.refresh();
    } catch (submitError) {
      if (isApiError(submitError)) setFieldErrors(submitError.fieldErrors);
      setError(toUserMessage(submitError));
      // Scroll the alert into view — on a long form the error is otherwise
      // rendered off-screen and the submit appears to do nothing.
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6" noValidate>
      {error && (
        <Alert tone="danger" title="Could not save this listing">
          {error}
        </Alert>
      )}

      <Card className="space-y-5 p-6">
        <h2 className="text-base font-semibold text-ink-900">Basics</h2>

        <Field
          label="Listing title"
          htmlFor="title"
          error={fieldErrors.title}
          hint="10–160 characters. Buyers scan this first — lead with the configuration and locality."
          required
        >
          <Input
            id="title"
            value={form.title}
            invalid={Boolean(fieldErrors.title)}
            onChange={(event) => setForm({ ...form, title: event.target.value })}
            placeholder="3 BHK apartment in Prestige Lakeside, Whitefield"
            maxLength={160}
            required
          />
        </Field>

        <Field
          label="Description"
          htmlFor="description"
          error={fieldErrors.description}
          hint={`${form.description.length}/8000 characters (minimum 30)`}
          required
        >
          <Textarea
            id="description"
            value={form.description}
            invalid={Boolean(fieldErrors.description)}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            className="min-h-40"
            maxLength={8000}
            required
          />
        </Field>

        <div className="grid gap-5 sm:grid-cols-3">
          <Field label="I want to" htmlFor="listingType" required>
            <Select
              id="listingType"
              value={form.listingType}
              onChange={(event) =>
                setForm({ ...form, listingType: event.target.value as typeof form.listingType })
              }
            >
              {LISTING_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.value === 'SALE' ? 'Sell' : 'Rent out'}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Property type" htmlFor="propertyType" required>
            <Select
              id="propertyType"
              value={form.propertyType}
              onChange={(event) =>
                setForm({ ...form, propertyType: event.target.value as typeof form.propertyType })
              }
            >
              {PROPERTY_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Status" htmlFor="status" hint="Drafts are visible only to you.">
            <Select
              id="status"
              value={form.status}
              onChange={(event) =>
                setForm({ ...form, status: event.target.value as typeof form.status })
              }
            >
              <option value="PUBLISHED">Published</option>
              <option value="DRAFT">Draft</option>
              {isEdit && (
                <option value={isRent ? 'RENTED' : 'SOLD'}>{isRent ? 'Rented out' : 'Sold'}</option>
              )}
              {isEdit && <option value="ARCHIVED">Archived</option>}
            </Select>
          </Field>
        </div>
      </Card>

      <Card className="space-y-5 p-6">
        <h2 className="text-base font-semibold text-ink-900">Pricing</h2>

        <div className="grid gap-5 sm:grid-cols-3">
          <Field
            label={isRent ? 'Monthly rent (₹)' : 'Price (₹)'}
            htmlFor="price"
            error={fieldErrors.price}
            required
          >
            <Input
              id="price"
              type="number"
              min={1}
              value={form.price}
              invalid={Boolean(fieldErrors.price)}
              onChange={(event) => setForm({ ...form, price: event.target.value })}
              required
            />
          </Field>

          {isRent && (
            <Field label="Security deposit (₹)" htmlFor="deposit" error={fieldErrors.deposit}>
              <Input
                id="deposit"
                type="number"
                min={0}
                value={form.deposit}
                onChange={(event) => setForm({ ...form, deposit: event.target.value })}
              />
            </Field>
          )}

          <Field label="Monthly maintenance (₹)" htmlFor="maintenanceMonthly">
            <Input
              id="maintenanceMonthly"
              type="number"
              min={0}
              value={form.maintenanceMonthly}
              onChange={(event) => setForm({ ...form, maintenanceMonthly: event.target.value })}
            />
          </Field>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-700">
          <input
            type="checkbox"
            className="size-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
            checked={form.isNegotiable}
            onChange={(event) => setForm({ ...form, isNegotiable: event.target.checked })}
          />
          Price is negotiable
        </label>
      </Card>

      <Card className="space-y-5 p-6">
        <h2 className="text-base font-semibold text-ink-900">Configuration</h2>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {!isPlot && (
            <>
              <Field label="Bedrooms" htmlFor="bedrooms" error={fieldErrors.bedrooms}>
                <Input
                  id="bedrooms"
                  type="number"
                  min={0}
                  max={20}
                  value={form.bedrooms}
                  onChange={(event) => setForm({ ...form, bedrooms: event.target.value })}
                />
              </Field>
              <Field label="Bathrooms" htmlFor="bathrooms">
                <Input
                  id="bathrooms"
                  type="number"
                  min={0}
                  max={20}
                  value={form.bathrooms}
                  onChange={(event) => setForm({ ...form, bathrooms: event.target.value })}
                />
              </Field>
              <Field label="Balconies" htmlFor="balconies">
                <Input
                  id="balconies"
                  type="number"
                  min={0}
                  max={20}
                  value={form.balconies}
                  onChange={(event) => setForm({ ...form, balconies: event.target.value })}
                />
              </Field>
            </>
          )}

          <Field
            label="Built-up area (sq.ft.)"
            htmlFor="areaSqft"
            error={fieldErrors.areaSqft}
            required
          >
            <Input
              id="areaSqft"
              type="number"
              min={50}
              value={form.areaSqft}
              invalid={Boolean(fieldErrors.areaSqft)}
              onChange={(event) => setForm({ ...form, areaSqft: event.target.value })}
              required
            />
          </Field>

          {!isPlot && (
            <>
              <Field
                label="Carpet area (sq.ft.)"
                htmlFor="carpetAreaSqft"
                error={fieldErrors.carpetAreaSqft}
              >
                <Input
                  id="carpetAreaSqft"
                  type="number"
                  min={1}
                  value={form.carpetAreaSqft}
                  invalid={Boolean(fieldErrors.carpetAreaSqft)}
                  onChange={(event) => setForm({ ...form, carpetAreaSqft: event.target.value })}
                />
              </Field>
              <Field label="Floor number" htmlFor="floorNumber" error={fieldErrors.floorNumber}>
                <Input
                  id="floorNumber"
                  type="number"
                  value={form.floorNumber}
                  invalid={Boolean(fieldErrors.floorNumber)}
                  onChange={(event) => setForm({ ...form, floorNumber: event.target.value })}
                />
              </Field>
              <Field label="Total floors" htmlFor="totalFloors">
                <Input
                  id="totalFloors"
                  type="number"
                  min={0}
                  value={form.totalFloors}
                  onChange={(event) => setForm({ ...form, totalFloors: event.target.value })}
                />
              </Field>
              <Field label="Age (years)" htmlFor="ageYears">
                <Input
                  id="ageYears"
                  type="number"
                  min={0}
                  value={form.ageYears}
                  onChange={(event) => setForm({ ...form, ageYears: event.target.value })}
                />
              </Field>
              <Field label="Furnishing" htmlFor="furnishing">
                <Select
                  id="furnishing"
                  value={form.furnishing}
                  onChange={(event) =>
                    setForm({ ...form, furnishing: event.target.value as typeof form.furnishing })
                  }
                >
                  {FURNISHINGS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
        </div>
      </Card>

      <Card className="space-y-5 p-6">
        <h2 className="text-base font-semibold text-ink-900">Location</h2>

        <div className="grid gap-5 sm:grid-cols-3">
          <Field label="City" htmlFor="cityId" error={fieldErrors.cityId} required>
            <Select
              id="cityId"
              value={form.cityId}
              onChange={(event) => setForm({ ...form, cityId: event.target.value })}
              required
            >
              {cities.map((city) => (
                <option key={city.id} value={city.id}>
                  {city.name}, {city.state}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Address" htmlFor="addressLine" className="sm:col-span-2">
            <Input
              id="addressLine"
              value={form.addressLine}
              onChange={(event) => setForm({ ...form, addressLine: event.target.value })}
              placeholder="Street and building name"
              maxLength={255}
            />
          </Field>

          <Field label="PIN code" htmlFor="pincode" error={fieldErrors.pincode}>
            <Input
              id="pincode"
              inputMode="numeric"
              value={form.pincode}
              invalid={Boolean(fieldErrors.pincode)}
              onChange={(event) => setForm({ ...form, pincode: event.target.value })}
              maxLength={10}
            />
          </Field>
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold text-ink-900">Amenities</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {AMENITIES.map((amenity) => (
            <label
              key={amenity.value}
              className="flex cursor-pointer items-center gap-2 text-sm text-ink-600"
            >
              <input
                type="checkbox"
                className="size-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
                checked={amenities.includes(amenity.value)}
                onChange={() =>
                  setAmenities((current) =>
                    current.includes(amenity.value)
                      ? current.filter((entry) => entry !== amenity.value)
                      : [...current, amenity.value],
                  )
                }
              />
              {amenity.label}
            </label>
          ))}
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold text-ink-900">Photos</h2>
        <ImageUploader
          propertyId={existing?.id}
          existingImages={existing?.images ?? []}
          onPendingFilesChange={setPendingFiles}
        />
      </Card>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" size="lg" loading={submitting}>
          {isEdit ? 'Save changes' : 'Publish listing'}
        </Button>
      </div>
    </form>
  );
}
