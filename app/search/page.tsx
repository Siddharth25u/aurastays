
"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ChevronDown,
  Filter,
  MapPin,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";

import Navbar from "@/components/Navbar";
import HotelCard from "@/components/HotelCard";
import type { Hotel } from "@/data/hotels";
import { supabase } from "@/lib/supabase";

type SearchHotel = Hotel & { dbId: string; startingPrice: number };

function SearchResultsContent() {
  const searchParams = useSearchParams();

  const searchLocation =
    searchParams.get("location")?.trim() || "";

  const checkIn = searchParams.get("checkIn") || "";
  const checkOut = searchParams.get("checkOut") || "";
  const guests = searchParams.get("guests") || "2";
  const requestedRooms = searchParams.get("rooms") || "1";

  const [hotels, setHotels] = useState<SearchHotel[]>([]);
  const [hotelsLoading, setHotelsLoading] = useState(true);
  const [hotelsError, setHotelsError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadHotels() {
      setHotelsLoading(true);
      setHotelsError("");
      try {
        const { data: hotelRows, error: hotelError } = await supabase
          .from("hotels")
          .select("id, slug, name, location, type, description, rating, review_count, image")
          .order("created_at", { ascending: false });
        if (hotelError) throw hotelError;

        const rows = hotelRows ?? [];
        let availabilityByHotel = new Map<string, number>();
        if (Boolean(checkIn) !== Boolean(checkOut)) {
          throw new Error("Select both check-in and check-out dates to search availability.");
        }
        if (checkIn && checkOut) {
          const requestedGuests = Number(guests);
          const requestedRoomCount = Number(requestedRooms);
          if (!Number.isInteger(requestedGuests) || requestedGuests < 1 || requestedGuests > 50) {
            throw new Error("Guest count must be between 1 and 50.");
          }
          if (!Number.isInteger(requestedRoomCount) || requestedRoomCount < 1 || requestedRoomCount > 5) {
            throw new Error("Room count must be between 1 and 5.");
          }
          const { data: availabilityRows, error: availabilityError } = await supabase.rpc("search_available_hotels", {
            p_check_in: checkIn,
            p_check_out: checkOut,
            p_guests: requestedGuests,
            p_rooms: requestedRoomCount,
          });
          if (availabilityError) throw availabilityError;
          availabilityByHotel = new Map<string, number>((availabilityRows ?? []).map((item: { hotel_id: string; starting_price: number | string }): [string, number] => [String(item.hotel_id), Number(item.starting_price)]));
        }
        const ids = rows.map((row) => row.id);
        const { data: roomRows, error: roomError } = ids.length
          ? await supabase.from("rooms").select("hotel_id, price, amenities").in("hotel_id", ids)
          : { data: [], error: null };
        if (roomError) throw roomError;

        const roomData = new Map<string, { prices: number[]; amenities: Set<string> }>();
        for (const room of roomRows ?? []) {
          const group = roomData.get(room.hotel_id) ?? { prices: [], amenities: new Set<string>() };
          const price = Number(room.price);
          if (Number.isFinite(price) && price > 0) group.prices.push(price);
          if (Array.isArray(room.amenities)) {
            room.amenities.forEach((item: unknown) => {
              const value = String(item).trim();
              if (value) group.amenities.add(value);
            });
          }
          roomData.set(room.hotel_id, group);
        }

        const mapped: SearchHotel[] = rows.filter((row) => !checkIn || !checkOut || availabilityByHotel.has(String(row.id))).map((row) => {
          const group = roomData.get(row.id);
          const startingPrice = availabilityByHotel.get(String(row.id)) ?? (group?.prices.length ? Math.min(...group.prices) : 0);
          return {
            id: String(row.id),
            dbId: String(row.id),
            slug: String(row.slug ?? ""),
            name: String(row.name ?? "Unnamed property"),
            location: String(row.location ?? ""),
            type: String(row.type ?? "Hotel"),
            rating: Number(row.rating ?? 0),
            reviews: Number(row.review_count ?? 0),
            price: startingPrice,
            startingPrice,
            image: String(row.image ?? ""),
            description: String(row.description ?? ""),
            amenities: Array.from(group?.amenities ?? []),
          };
        }).filter((hotel) => hotel.slug.length > 0 && hotel.price > 0);

        if (active) setHotels(mapped);
      } catch (error) {
        console.error("Search hotel loading error:", error);
        if (active) setHotelsError(error instanceof Error ? error.message : "Hotels could not be loaded.");
      } finally {
        if (active) setHotelsLoading(false);
      }
    }

    loadHotels();
    return () => { active = false; };
  }, [checkIn, checkOut, guests, requestedRooms]);

  const [maxPrice, setMaxPrice] = useState(12000);
  const [minRating, setMinRating] = useState(0);
  const [hotelType, setHotelType] = useState("All");
  const [selectedLocation, setSelectedLocation] =
    useState("Anywhere");
  const [selectedAmenities, setSelectedAmenities] =
    useState<string[]>([]);
  const [sortBy, setSortBy] = useState("recommended");
  const [mobileFiltersOpen, setMobileFiltersOpen] =
    useState(false);

  const locations = [
    "Anywhere",
    ...Array.from(
      new Set(hotels.map((hotel) => hotel.location)),
    ),
  ];

  const hotelTypes = [
    "All",
    ...Array.from(
      new Set(hotels.map((hotel) => hotel.type)),
    ),
  ];

  const amenities = Array.from(
    new Set(
      hotels.flatMap((hotel) => hotel.amenities),
    ),
  );

  const filteredHotels = useMemo(() => {
    const searchTerm = searchLocation.toLowerCase();

    let result = hotels.filter((hotel) => {
      // Partial location search
      const matchesSearchLocation =
        !searchTerm ||
        hotel.location.toLowerCase().includes(searchTerm) ||
        hotel.name.toLowerCase().includes(searchTerm) ||
        hotel.type.toLowerCase().includes(searchTerm);

      // Sidebar location filter
      const matchesSelectedLocation =
        selectedLocation === "Anywhere" ||
        hotel.location === selectedLocation;

      const matchesPrice = maxPrice >= 12000 || hotel.price <= maxPrice;

      const matchesRating = hotel.rating >= minRating;

      const matchesType =
        hotelType === "All" ||
        hotel.type === hotelType;

      const matchesAmenities =
        selectedAmenities.length === 0 ||
        selectedAmenities.every((amenity) =>
          hotel.amenities.includes(amenity),
        );

      return (
        matchesSearchLocation &&
        matchesSelectedLocation &&
        matchesPrice &&
        matchesRating &&
        matchesType &&
        matchesAmenities
      );
    });

    if (sortBy === "rating") {
      result = [...result].sort(
        (a, b) => b.rating - a.rating,
      );
    }

    if (sortBy === "low") {
      result = [...result].sort(
        (a, b) => a.price - b.price,
      );
    }

    if (sortBy === "high") {
      result = [...result].sort(
        (a, b) => b.price - a.price,
      );
    }

    return result;
  }, [
    searchLocation,
    selectedLocation,
    maxPrice,
    minRating,
    hotelType,
    selectedAmenities,
    sortBy,
    hotels,
  ]);

  const toggleAmenity = (amenity: string) => {
    setSelectedAmenities((current) =>
      current.includes(amenity)
        ? current.filter((item) => item !== amenity)
        : [...current, amenity],
    );
  };

  const clearFilters = () => {
    setMaxPrice(12000);
    setMinRating(0);
    setHotelType("All");
    setSelectedLocation("Anywhere");
    setSelectedAmenities([]);
  };

  const formatDate = (date: string) => {
    if (!date) return "Select date";

    return new Date(`${date}T00:00:00`).toLocaleDateString(
      "en-IN",
      {
        day: "numeric",
        month: "short",
        year: "numeric",
      },
    );
  };

  const headingLocation = searchLocation || "Anywhere";

  return (
    <main className="min-h-screen bg-[#f7f5f0] text-neutral-900">
      {/* HEADER */}
      <section className="relative overflow-hidden bg-[#171717] pt-28 text-white sm:pt-32">
        <Navbar />

        <div className="mx-auto max-w-7xl px-5 pb-12 sm:px-8 lg:px-10">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-white/50">
            Discover stays
          </p>

          <h1 className="mt-3 text-4xl font-medium tracking-tight sm:text-5xl">
            Stays in{" "}
            <span className="font-serif italic font-normal">
              {headingLocation}
            </span>
          </h1>

          <div className="mt-6 flex flex-wrap gap-3 text-sm text-white/70">
            <div className="flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-2">
              <MapPin size={15} />
              {headingLocation}
            </div>

            <div className="rounded-full border border-white/15 bg-white/5 px-4 py-2">
              {formatDate(checkIn)} — {formatDate(checkOut)}
            </div>

            <div className="rounded-full border border-white/15 bg-white/5 px-4 py-2">
              {guests} {guests === "1" ? "Guest" : "Guests"}
            </div>
          </div>
        </div>
      </section>

      {/* CONTENT */}
      <section className="mx-auto max-w-7xl px-5 py-8 sm:px-8 lg:px-10">
        {/* TOP BAR */}
        <div className="flex flex-col gap-4 border-b border-neutral-200 pb-6 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-neutral-500">
            {filteredHotels.length}{" "}
            {filteredHotels.length === 1 ? "stay" : "stays"} found
          </p>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className="flex items-center gap-2 rounded-full border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium md:hidden"
            >
              <Filter size={16} />
              Filters
            </button>

            <button
              type="button"
              onClick={clearFilters}
              className="hidden text-sm font-medium text-neutral-500 hover:text-neutral-900 sm:block"
            >
              Clear filters
            </button>

            <div className="relative">
              <select
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value)}
                className="appearance-none rounded-full border border-neutral-300 bg-white py-2.5 pl-4 pr-10 text-sm font-medium outline-none"
              >
                <option value="recommended">Recommended</option>
                <option value="rating">Top Rated</option>
                <option value="low">Price Low → High</option>
                <option value="high">Price High → Low</option>
              </select>

              <ChevronDown
                size={15}
                className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2"
              />
            </div>
          </div>
        </div>

        {/* MAIN GRID */}
        <div className="mt-8 grid gap-8 lg:grid-cols-[260px_1fr]">
          {/* DESKTOP FILTERS */}
          <aside className="hidden lg:block">
            <FilterPanel
              maxPrice={maxPrice}
              setMaxPrice={setMaxPrice}
              minRating={minRating}
              setMinRating={setMinRating}
              hotelType={hotelType}
              setHotelType={setHotelType}
              selectedLocation={selectedLocation}
              setSelectedLocation={setSelectedLocation}
              selectedAmenities={selectedAmenities}
              toggleAmenity={toggleAmenity}
              locations={locations}
              hotelTypes={hotelTypes}
              amenities={amenities}
              clearFilters={clearFilters}
            />
          </aside>

          {/* RESULTS */}
          <div>
            {hotelsLoading ? (
              <div className="flex min-h-[420px] items-center justify-center rounded-3xl bg-white text-sm text-neutral-500">Loading stays...</div>
            ) : hotelsError ? (
              <div role="alert" className="rounded-3xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">Unable to load stays: {hotelsError}</div>
            ) : filteredHotels.length > 0 ? (
              <div className="grid gap-6 md:grid-cols-2">
                {filteredHotels.map((hotel) => (
                  <HotelCard key={hotel.id} hotel={hotel} />
                ))}
              </div>
            ) : (
              <div className="flex min-h-[420px] flex-col items-center justify-center rounded-3xl bg-white px-6 text-center">
                <div className="rounded-full bg-neutral-100 p-4">
                  <SlidersHorizontal size={24} />
                </div>

                <h2 className="mt-5 text-2xl font-semibold">
                  No stays found
                </h2>

                <p className="mt-2 max-w-md text-sm leading-6 text-neutral-500">
                  No properties match your current search or filters.
                  Try another location or clear the filters.
                </p>

                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-6 rounded-full bg-neutral-900 px-6 py-3 text-sm font-semibold text-white transition hover:bg-neutral-700"
                >
                  Clear all filters
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* MOBILE FILTER DRAWER */}
      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-[100] bg-black/40 lg:hidden">
          <div className="absolute bottom-0 left-0 right-0 max-h-[90vh] overflow-y-auto rounded-t-[2rem] bg-[#f7f5f0] p-6">
            <div className="mb-6 flex items-center justify-between">
              <h2 className="text-xl font-semibold">Filters</h2>

              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="rounded-full bg-white p-2"
                aria-label="Close filters"
              >
                <X size={20} />
              </button>
            </div>

            <FilterPanel
              maxPrice={maxPrice}
              setMaxPrice={setMaxPrice}
              minRating={minRating}
              setMinRating={setMinRating}
              hotelType={hotelType}
              setHotelType={setHotelType}
              selectedLocation={selectedLocation}
              setSelectedLocation={setSelectedLocation}
              selectedAmenities={selectedAmenities}
              toggleAmenity={toggleAmenity}
              locations={locations}
              hotelTypes={hotelTypes}
              amenities={amenities}
              clearFilters={clearFilters}
            />

            <button
              type="button"
              onClick={() => setMobileFiltersOpen(false)}
              className="mt-6 w-full rounded-full bg-neutral-900 py-3.5 text-sm font-semibold text-white"
            >
              Show {filteredHotels.length}{" "}
              {filteredHotels.length === 1 ? "stay" : "stays"}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

/* FILTER PANEL */

type FilterPanelProps = {
  maxPrice: number;
  setMaxPrice: (value: number) => void;
  minRating: number;
  setMinRating: (value: number) => void;
  hotelType: string;
  setHotelType: (value: string) => void;
  selectedLocation: string;
  setSelectedLocation: (value: string) => void;
  selectedAmenities: string[];
  toggleAmenity: (amenity: string) => void;
  locations: string[];
  hotelTypes: string[];
  amenities: string[];
  clearFilters: () => void;
};

function FilterPanel({
  maxPrice,
  setMaxPrice,
  minRating,
  setMinRating,
  hotelType,
  setHotelType,
  selectedLocation,
  setSelectedLocation,
  selectedAmenities,
  toggleAmenity,
  locations,
  hotelTypes,
  amenities,
  clearFilters,
}: FilterPanelProps) {
  return (
    <div className="rounded-3xl bg-white p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={18} />
          <h2 className="font-semibold">Filters</h2>
        </div>

        <button
          type="button"
          onClick={clearFilters}
          className="text-xs font-medium text-neutral-500 hover:text-neutral-900"
        >
          Clear
        </button>
      </div>

      {/* LOCATION */}
      <div className="mt-7">
        <h3 className="text-sm font-semibold">Location</h3>

        <div className="mt-3 space-y-2">
          {locations.map((location) => (
            <button
              key={location}
              type="button"
              onClick={() => setSelectedLocation(location)}
              className={`w-full rounded-xl px-3 py-2 text-left text-sm transition ${
                selectedLocation === location
                  ? "bg-neutral-900 text-white"
                  : "hover:bg-neutral-100"
              }`}
            >
              {location}
            </button>
          ))}
        </div>
      </div>

      {/* PRICE */}
      <div className="mt-8">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Price per night</h3>

          <span className="text-xs text-neutral-500">
            ₹{maxPrice.toLocaleString("en-IN")}
          </span>
        </div>

        <input
          type="range"
          min="3000"
          max="12000"
          step="500"
          value={maxPrice}
          onChange={(event) => setMaxPrice(Number(event.target.value))}
          className="mt-4 w-full accent-neutral-900"
        />

        <div className="mt-1 flex justify-between text-xs text-neutral-400">
          <span>₹3,000</span>
          <span>₹12,000+</span>
        </div>
      </div>

      {/* RATING */}
      <div className="mt-8">
        <h3 className="text-sm font-semibold">Rating</h3>

        <div className="mt-3 space-y-2">
          {[0, 4.5, 4.7, 4.8, 4.9].map((rating) => (
            <button
              key={rating}
              type="button"
              onClick={() => setMinRating(rating)}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm transition ${
                minRating === rating
                  ? "bg-neutral-900 text-white"
                  : "hover:bg-neutral-100"
              }`}
            >
              {rating === 0 ? (
                "All ratings"
              ) : (
                <>
                  <Star size={14} className="fill-current" />
                  {rating}+
                </>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* HOTEL TYPE */}
      <div className="mt-8">
        <h3 className="text-sm font-semibold">Hotel type</h3>

        <div className="mt-3 space-y-2">
          {hotelTypes.map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => setHotelType(type)}
              className={`w-full rounded-xl px-3 py-2 text-left text-sm transition ${
                hotelType === type
                  ? "bg-neutral-900 text-white"
                  : "hover:bg-neutral-100"
              }`}
            >
              {type}
            </button>
          ))}
        </div>
      </div>

      {/* AMENITIES */}
      <div className="mt-8">
        <h3 className="text-sm font-semibold">Amenities</h3>

        <div className="mt-3 space-y-2">
          {amenities.map((amenity) => {
            const selected = selectedAmenities.includes(amenity);

            return (
              <button
                key={amenity}
                type="button"
                onClick={() => toggleAmenity(amenity)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition ${
                  selected
                    ? "bg-neutral-900 text-white"
                    : "hover:bg-neutral-100"
                }`}
              >
                <span>{amenity}</span>

                {selected && (
                  <span className="text-xs">✓</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* PAGE EXPORT */

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#f7f5f0]">
          <div className="text-sm text-neutral-500">
            Loading stays...
          </div>
        </div>
      }
    >
      <SearchResultsContent />
    </Suspense>
  );
}