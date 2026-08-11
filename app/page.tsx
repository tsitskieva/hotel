import { Care } from "@/components/landing/Care";
import { DirectBooking } from "@/components/landing/DirectBooking";
import { Faq } from "@/components/landing/Faq";
import { Footer } from "@/components/landing/Footer";
import { Hero } from "@/components/landing/Hero";
import { Location } from "@/components/landing/Location";
import { Reviews } from "@/components/landing/Reviews";
import { ReviewsTransition } from "@/components/landing/ReviewsTransition";
import { Rooms } from "@/components/landing/Rooms";
import { BookingProvider } from "@/components/booking/BookingProvider";

export default function Home() {
  return (
    <BookingProvider>
      <Hero />
      <Rooms />
      <Care />
      <Location />
      <ReviewsTransition />
      <Reviews />
      <DirectBooking />
      <Faq />
      <Footer />
    </BookingProvider>
  );
}
