import { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Package,
  MapPin,
  ShieldCheck,
  CheckCircle2,
  Search,
  LogIn,
  LayoutDashboard,
  X,
  Building2,
  Plus,
  Menu,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import ContributionModal from '../components/submissions/ContributionModal';
import AuthPromptModal from '../components/submissions/AuthPromptModal';
import LandingMarketingSections from '../components/landing/LandingMarketingSections';
import ProductCardDetail from '../components/landing/ProductCardDetail';
import ProductImage from '../components/catalog/ProductImage';
import { CURATED_PRODUCT_NAMES, getCuratedProductImage } from '../data/curatedProductImages';
import { getSafeUrl } from '../utils/security';
import { getStatusConfig, getEstablishmentPhoto, getTodayIsoDate } from '../data/constants';

const INITIAL_RECENT_ESTABLISHMENTS = [
  {
    id: '80a35ff3-cf63-4c94-97cb-ba9cd807b6ef',
    name: 'Aldznisa Halal Food',
    type: 'Halal Carinderia',
    address: 'W34J+4JV, Lustre St, Zamboanga City, Zamboanga del Sur, Philippines',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'muslim_owned',
    admin_notes: '[Tier: muslim_owned] Synced from Muslim in Manila (ID: 1161). Amenities: Standard Dining.',
    description: 'Traditional Tausug and Muslim Filipino carinderia along Lustre Street in Zamboanga City, serving home-cooked morning and lunchtime rice meals. Muslim-owned and operated with pork-free kitchen.',
  },
  {
    id: 'b6e80b2a-6379-4e7a-9773-452fcf118d09',
    name: 'Al Halal Grill',
    type: 'Barbecue House',
    address: '193 Don Toribio St, Zamboanga City, Philippines',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'muslim_friendly',
    admin_notes: '[Tier: muslim_friendly] Synced from Muslim in Manila (ID: 1157). Amenities: Pork-Free Kitchen.',
    description: 'Local barbecue grill house on Don Toribio Street in Zamboanga City, serving flame-grilled chicken, beef skewers, and rice meals. Operates an owner-declared pork-free kitchen with dine-in and takeout options.',
    facebook_url: 'https://www.facebook.com/profile.php?id=100063764421505',
    logo_url: '/establishments/al-halal-grill.jpg',
  },
  {
    id: 'a091b028-4a49-4123-9596-eeb47e410b49',
    name: "Andy's Satti",
    type: 'Satti House',
    address: 'W39Q+Q63, Don Toribio St, Zamboanga City, 7000 Zamboanga del Sur, Philippines',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'muslim_owned',
    admin_notes: '[Tier: muslim_owned] Synced from Muslim in Manila (ID: 660). Amenities: Parking.',
    description: 'Well-known traditional satti dining house along Don Toribio Street, featuring skewered beef and chicken served in sweet and spicy satti broth with rice cubes. Muslim-owned and pork-free.',
  },
  {
    id: '2963602c-699b-4f27-8bc5-cff67277df18',
    name: 'AntiEns Home of Authentic Muslim Cuisine',
    type: 'Tausug Cuisine Restaurant',
    address: 'Pilar St, Zamboanga City, 7000 Zamboanga del Sur, Philippines',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'muslim_owned',
    admin_notes: '[Tier: muslim_owned] Synced from Muslim in Manila (ID: 657). Amenities: 100% Alcohol-Free Premises, Pork-Free Kitchen.',
    description: 'Traditional Tausug dining establishment at Yubenco Tetuan, preparing Moro specialties including biyungkus kagang, traditional Latal platter sets, and native pastries. Muslim-owned kitchen.',
  },
  {
    id: '313afb85-516c-40e5-a0de-6bce43c577d0',
    name: 'Bambas by Chef Mick',
    type: 'Casual Dining Bistro',
    address: 'MP Tower, Nuñez Ext. St, Barangay Zone IV, Zamboanga City, 7000 Zamboanga del Sur, Philippines',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'muslim_friendly',
    admin_notes: '[Tier: muslim_friendly] Synced from Muslim in Manila (ID: 1156). Amenities: Standard Dining.',
    description: 'Casual dining bistro on Campaner Street offering modern comfort meals, pasta, and savory plates. Provides pork-free accommodations for Muslim diners.',
  },
  {
    id: 'bd22d2e5-955d-4de0-86c1-e2c410991a28',
    name: 'Bandit Burger',
    type: 'Burger House',
    address: 'Veterans Ave Ext., Zamboanga City, 7000 Zamboanga del Sur, Philippines',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'halal_certified',
    facebook_url: 'https://www.facebook.com/banditburger',
    admin_notes: '[Tier: halal_certified] Synced from Muslim in Manila (ID: 1237). Amenities: Standard Dining.',
    description: 'Smash burger establishment on Veterans Avenue Extension serving handcrafted beef patties, specialty burgers, and fries. Formally certified Halal by the Ulama Council of Zamboanga Peninsula.',
  },
  {
    id: 'bay-tal-mal-initial',
    name: 'Bay Tal Mal Restaurant Zamboanga City',
    type: 'Moro & Tausug Restaurant',
    address: '4th Floor, SM City Mindpro, La Purisima St, Zamboanga City, 7000 Zamboanga del Sur, Philippines',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'halal_certified',
    admin_notes: '[Tier: halal_certified] Synced from Muslim in Manila (ID: 468). Amenities: Air-Conditioned, Prayer Room Nearby.',
    description: 'Flagship Moro and Tausug restaurant located at SM City Mindpro, serving authentic Latal platters, beef kulma, and traditional dishes in a Moroccan-inspired setting. Halal certified by MMHCBI.',
  },
  {
    id: 'chick-n-cow-initial',
    name: "Chick N' Cow Hotpot",
    type: 'Hotpot & Tabletop Grill',
    address: 'NS Building, MCLL Highway, Putik, Zamboanga City',
    city: 'Zamboanga City',
    halal_status: 'verified',
    halal_tier: 'halal_certified',
    admin_notes: '[Tier: halal_certified] Certified Halal by Ulama Council of Zamboanga Peninsula (UCZP), May 2026 (2 years).',
    description: 'Hotpot and tabletop grill dining venue along MCLL Highway in Putik, Zamboanga City. Formally certified Halal by the Ulama Council of Zamboanga Peninsula.',
  },
];

function getEstablishmentTierLabel(establishment) {
  return getStatusConfig(establishment).label;
}

function getEstablishmentImageUrl(establishment) {
  if (!establishment) return null;
  if (establishment.logo_url === 'none' || establishment.photo_url === 'none') return null;
  const customPhoto = getSafeUrl(establishment.logo_url || establishment.certificate_url);
  if (customPhoto) return customPhoto;
  return getEstablishmentPhoto(establishment);
}

function selectFeaturedProducts(products, limit = 8) {
  const candidates = Array.isArray(products) ? products : [];
  const selected = [];
  const remaining = [...candidates];
  const brandCounts = new Map();
  const categoryCounts = new Map();

  while (selected.length < limit && remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = Number.POSITIVE_INFINITY;

    remaining.forEach((product, index) => {
      const brand = (product.brand || product.manufacturers?.name || product.name || '').trim().toLowerCase();
      const category = (product.category || '').trim().toLowerCase();
      const imagePriority = getCuratedProductImage(product) ? -100 : 0;
      const score = imagePriority + (brandCounts.get(brand) || 0) * 2 + (categoryCounts.get(category) || 0);

      if (score < bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });

    const [product] = remaining.splice(bestIndex, 1);
    const brand = (product.brand || product.manufacturers?.name || product.name || '').trim().toLowerCase();
    const category = (product.category || '').trim().toLowerCase();
    selected.push(product);
    brandCounts.set(brand, (brandCounts.get(brand) || 0) + 1);
    categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
  }

  return selected;
}

export default function LandingPage({ onViewChange, userRole }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [allProducts, setAllProducts] = useState([]);
  const [recentProducts, setRecentProducts] = useState([]);
  const [isLoadingRecentProducts, setIsLoadingRecentProducts] = useState(true);
  const [activeRecentProductIndex, setActiveRecentProductIndex] = useState(0);
  const [selectedRecentProduct, setSelectedRecentProduct] = useState(null);
  const [allEstablishments, setAllEstablishments] = useState([]);
  const [recentEstablishments, setRecentEstablishments] = useState(INITIAL_RECENT_ESTABLISHMENTS);
  const [activeRecentEstablishmentIndex, setActiveRecentEstablishmentIndex] = useState(0);

  const recentProductsDisplay = recentProducts;
  const recentEstablishmentsDisplay = recentEstablishments;
  const [showContributionModal, setShowContributionModal] = useState(false);
  const [showAuthPrompt, setShowAuthPrompt] = useState(false);
  const [initialContributionTab, setInitialContributionTab] = useState('establishment');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState('');
  const [activeScanStep, setActiveScanStep] = useState(0);
  const [scanStepPaused, setScanStepPaused] = useState(false);
  const [prefersReducedMotion] = useState(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );

  useEffect(() => {
    if (scanStepPaused || prefersReducedMotion) return undefined;
    const timer = window.setInterval(() => {
      setActiveScanStep((prev) => (prev + 1) % 3);
    }, 2200);
    return () => window.clearInterval(timer);
  }, [scanStepPaused, prefersReducedMotion]);

  const getScanStepCardClass = (stepIndex, isVerdictCard = false) => {
    if (prefersReducedMotion) {
      return `rounded-xl border p-4 flex flex-col justify-between transition-all duration-500 ${
        isVerdictCard ? 'border-emerald-200 bg-[#EAF3ED]/70' : 'border-[#DCE7E0] bg-white'
      }`;
    }
    const isActive = activeScanStep === stepIndex;
    const activeSurface = isVerdictCard ? 'bg-[#EAF3ED]/75' : 'bg-white';
    return `rounded-xl border p-4 flex flex-col justify-between transition-all duration-500 ${
      isActive
        ? `${activeSurface} opacity-100 scale-100 border-emerald-400 ring-1 ring-emerald-500/20 shadow-md shadow-emerald-900/10`
        : 'bg-white opacity-40 scale-[0.985] border-[#DCE7E0] shadow-none'
    }`;
  };

  const handleOpenContribution = (tab = 'establishment') => {
    setInitialContributionTab(tab);
    if (!userRole) {
      setShowAuthPrompt(true);
    } else {
      setShowContributionModal(true);
    }
  };

  const searchDebounceRef = useRef(null);
  const landingScrollRef = useRef(null);
  const recentProductsScrollRef = useRef(null);
  const recentProductsPauseUntilRef = useRef(0);
  const recentEstablishmentsScrollRef = useRef(null);
  const recentEstablishmentsPauseUntilRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef(null);

  const pauseCarousel = (pauseRef) => {
    pauseRef.current = window.performance.timeOrigin + window.performance.now() + 6000;
  };

  const scrollRecentProducts = (direction) => {
    const carousel = recentProductsScrollRef.current;
    const cards = carousel?.querySelectorAll('[data-recent-product-card]');
    if (!carousel || !cards?.length) return;

    pauseCarousel(recentProductsPauseUntilRef);
    const gap = Number.parseFloat(getComputedStyle(carousel).columnGap) || 0;
    const step = cards[0].getBoundingClientRect().width + gap;
    const maxScroll = carousel.scrollWidth - carousel.clientWidth;

    if (direction > 0) {
      if (carousel.scrollLeft >= maxScroll - 8 || activeRecentProductIndex >= recentProducts.length - 1) {
        carousel.scrollTo({ left: 0, behavior: 'smooth' });
        return;
      }
      carousel.scrollBy({ left: step, behavior: 'smooth' });
    } else {
      if (carousel.scrollLeft <= 8 || activeRecentProductIndex === 0) {
        const lastIndex = Math.min(cards.length - 1, (recentProducts.length || 1) - 1);
        const targetCard = cards[lastIndex];
        if (targetCard) {
          carousel.scrollTo({ left: targetCard.offsetLeft - carousel.offsetLeft, behavior: 'smooth' });
        }
        return;
      }
      carousel.scrollBy({ left: -step, behavior: 'smooth' });
    }
  };

  const scrollToRecentProduct = (index) => {
    const carousel = recentProductsScrollRef.current;
    const card = carousel?.querySelectorAll('[data-recent-product-card]')[index];
    if (!carousel || !card) return;

    pauseCarousel(recentProductsPauseUntilRef);
    carousel.scrollTo({ left: card.offsetLeft - carousel.offsetLeft, behavior: 'smooth' });
    setActiveRecentProductIndex(index);
  };

  const handleRecentProductsScroll = (event) => {
    const carousel = event.currentTarget;
    const cards = [...carousel.querySelectorAll('[data-recent-product-card]')];
    if (!cards.length) return;

    const maxScroll = carousel.scrollWidth - carousel.clientWidth;
    if (maxScroll > 0 && carousel.scrollLeft >= maxScroll - 6) {
      const visibleStops = cards.filter((card) => card.offsetLeft - carousel.offsetLeft <= maxScroll + 8);
      setActiveRecentProductIndex(Math.max(0, visibleStops.length - 1));
      return;
    }

    let closestIndex = 0;
    let closestDistance = Infinity;
    cards.forEach((card, index) => {
      const distance = Math.abs(card.offsetLeft - carousel.offsetLeft - carousel.scrollLeft);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestIndex = index;
      }
    });
    const baseCount = recentProducts.length || 1;
    setActiveRecentProductIndex(closestIndex % baseCount);
  };

  const scrollRecentEstablishments = (direction) => {
    const carousel = recentEstablishmentsScrollRef.current;
    const cards = carousel?.querySelectorAll('[data-recent-establishment-card]');
    if (!carousel || !cards?.length) return;

    pauseCarousel(recentEstablishmentsPauseUntilRef);
    const gap = Number.parseFloat(getComputedStyle(carousel).columnGap) || 0;
    const step = cards[0].getBoundingClientRect().width + gap;
    const maxScroll = carousel.scrollWidth - carousel.clientWidth;

    if (direction > 0) {
      if (carousel.scrollLeft >= maxScroll - 8) {
        carousel.scrollTo({ left: 0, behavior: 'smooth' });
        return;
      }
      carousel.scrollBy({ left: step, behavior: 'smooth' });
    } else {
      if (carousel.scrollLeft <= 8) {
        carousel.scrollTo({ left: maxScroll, behavior: 'smooth' });
        return;
      }
      carousel.scrollBy({ left: -step, behavior: 'smooth' });
    }
  };

  const scrollToRecentEstablishment = (index) => {
    const carousel = recentEstablishmentsScrollRef.current;
    const card = carousel?.querySelectorAll('[data-recent-establishment-card]')[index];
    if (!carousel || !card) return;

    pauseCarousel(recentEstablishmentsPauseUntilRef);
    carousel.scrollTo({ left: card.offsetLeft - carousel.offsetLeft, behavior: 'smooth' });
    setActiveRecentEstablishmentIndex(index);
  };

  const handleRecentEstablishmentsScroll = (event) => {
    const carousel = event.currentTarget;
    const cards = [...carousel.querySelectorAll('[data-recent-establishment-card]')];
    if (!cards.length) return;

    const maxScroll = carousel.scrollWidth - carousel.clientWidth;
    if (maxScroll > 0 && carousel.scrollLeft >= maxScroll - 6) {
      const visibleStops = cards.filter((card) => card.offsetLeft - carousel.offsetLeft <= maxScroll + 8);
      setActiveRecentEstablishmentIndex(Math.max(0, visibleStops.length - 1));
      return;
    }

    let closestIndex = 0;
    let closestDistance = Infinity;
    cards.forEach((card, index) => {
      const distance = Math.abs(card.offsetLeft - carousel.offsetLeft - carousel.scrollLeft);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestIndex = index;
      }
    });
    const baseCount = recentEstablishments.length || 1;
    setActiveRecentEstablishmentIndex(closestIndex % baseCount);
  };

  // Scrollspy & Scroll Progress: dynamically track active section and topbar progress beam
  useEffect(() => {
    const container = landingScrollRef.current;
    if (!container) return;

    const handleScroll = () => {
      // Skip intermediate section overrides during click-triggered smooth scrolling
      if (programmaticScrollRef.current) return;

      const scrollTop = container.scrollTop;

      const headerOffset = window.innerWidth >= 640 ? 80 : 64;

      if (scrollTop < 180) {
        setActiveSection('');
        return;
      }

      if (container.scrollHeight - scrollTop - container.clientHeight < 40) {
        setActiveSection('certifiers');
        return;
      }

      const sections = ['features', 'how-it-works', 'certifiers'];
      const viewportCenter = headerOffset + (window.innerHeight - headerOffset) / 2;
      let closestId = '';
      let closestDistance = Infinity;

      for (const id of sections) {
        const el = document.getElementById(id);
        if (el) {
          const rect = el.getBoundingClientRect();
          const sectionCenter = rect.top + rect.height / 2;
          const distance = Math.abs(sectionCenter - viewportCenter);
          if (distance < closestDistance) {
            closestDistance = distance;
            closestId = id;
          }
        }
      }

      if (closestId) {
        setActiveSection(closestId);
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (programmaticScrollTimerRef.current) {
        clearTimeout(programmaticScrollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (recentProducts.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const intervalId = window.setInterval(() => {
      const carousel = recentProductsScrollRef.current;
      const firstCard = carousel?.querySelector('[data-recent-product-card]');
      if (
        !carousel ||
        !firstCard ||
        Date.now() < recentProductsPauseUntilRef.current ||
        carousel.matches(':hover') ||
        carousel.contains(document.activeElement)
      ) {
        return;
      }

      const gap = Number.parseFloat(getComputedStyle(carousel).columnGap) || 0;
      const step = firstCard.getBoundingClientRect().width + gap;
      const endPosition = carousel.scrollWidth - carousel.clientWidth;
      const nextPosition = carousel.scrollLeft + step;

      carousel.scrollTo({
        left: nextPosition >= endPosition - 8 ? 0 : nextPosition,
        behavior: 'smooth',
      });
    }, 4500);

    return () => window.clearInterval(intervalId);
  }, [recentProducts.length]);

  useEffect(() => {
    if (recentEstablishments.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const intervalId = window.setInterval(() => {
      const carousel = recentEstablishmentsScrollRef.current;
      const firstCard = carousel?.querySelector('[data-recent-establishment-card]');
      if (
        !carousel ||
        !firstCard ||
        Date.now() < recentEstablishmentsPauseUntilRef.current ||
        carousel.matches(':hover') ||
        carousel.contains(document.activeElement)
      ) {
        return;
      }

      const gap = Number.parseFloat(getComputedStyle(carousel).columnGap) || 0;
      const step = firstCard.getBoundingClientRect().width + gap;
      const endPosition = carousel.scrollWidth - carousel.clientWidth;
      const nextPosition = carousel.scrollLeft + step;

      carousel.scrollTo({
        left: nextPosition >= endPosition - 8 ? 0 : nextPosition,
        behavior: 'smooth',
      });
    }, 4500);

    return () => window.clearInterval(intervalId);
  }, [recentEstablishments.length]);

  // Mobile Menu accessibility: Lock background scroll and listen for Escape key
  useEffect(() => {
    if (!isMobileMenuOpen) return;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    const container = landingScrollRef.current;
    const originalOverflow = container ? container.style.overflowY : '';
    if (container) {
      container.style.overflowY = 'hidden';
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (container) {
        container.style.overflowY = originalOverflow || '';
      }
    };
  }, [isMobileMenuOpen]);

  const handleScrollToTop = () => {
    setIsMobileMenuOpen(false);
    setActiveSection('');
    programmaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current) clearTimeout(programmaticScrollTimerRef.current);
    programmaticScrollTimerRef.current = setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 650);

    if (landingScrollRef.current) {
      landingScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState({ view: 'landing', params: {} }, '', '/');
    }
  };

  const handleScrollToSection = (e, sectionId) => {
    if (e) e.preventDefault();
    const wasMobileMenuOpen = isMobileMenuOpen;
    setIsMobileMenuOpen(false);
    setActiveSection(sectionId);
    programmaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current) clearTimeout(programmaticScrollTimerRef.current);

    const performScroll = () => {
      const container = landingScrollRef.current;
      const target = document.getElementById(sectionId);
      if (container && target) {
        const isDesktop = window.innerWidth >= 640;
        const headerOffset = isDesktop ? 80 : 64;
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const sectionTopInScroll = container.scrollTop + (targetRect.top - containerRect.top);
        const visibleViewportHeight = container.clientHeight - headerOffset;
        const sectionHeight = target.offsetHeight;

        let scrollTarget = sectionTopInScroll - headerOffset;
        if (isDesktop && sectionHeight < visibleViewportHeight) {
          const sectionCenterInScroll = sectionTopInScroll + sectionHeight / 2;
          const visibleCenterOffset = headerOffset + visibleViewportHeight / 2;
          scrollTarget = sectionCenterInScroll - visibleCenterOffset;
        }

        container.scrollTo({
          top: Math.max(0, scrollTarget),
          behavior: 'smooth',
        });
      }

      programmaticScrollTimerRef.current = setTimeout(() => {
        programmaticScrollRef.current = false;
      }, 700);
    };

    if (wasMobileMenuOpen) {
      setTimeout(performScroll, 75);
    } else {
      performScroll();
    }
  };

  useEffect(() => {
    let isMounted = true;
    const loadRegistryData = async () => {
      try {
        const todayIso = getTodayIsoDate();
        const [prodRes, estRes, recentProductsRes, featuredImageProductsRes, recentEstablishmentsRes] = await Promise.all([
          supabase
            .from('products')
            .select('id, name, brand, category, status, expiry_date')
            .not('status', 'in', '(REJECTED,rejected,PENDING_VERIFICATION,pending,needs_review,draft,Flagged,flagged,Suspended,suspended,Expired,expired,EXPIRED,HARAM,haram)')
            .or(`expiry_date.is.null,expiry_date.gte.${todayIso}`)
            .limit(500),
          supabase
            .from('establishments')
            .select('id, name, address, halal_status, expiry_date')
            .not('halal_status', 'in', '(rejected,REJECTED,needs_review,pending,pending_review,flagged,suspended,expired,EXPIRED,permanently_closed,closed,demolished,relocated)')
            .or(`expiry_date.is.null,expiry_date.gte.${todayIso}`)
            .limit(300),
          supabase
            .from('products')
            .select('id, name, brand, category, status, image_url, created_at, expiry_date, certificate_no, certifying_body_id, source, source_url, admin_notes, manufacturers(name, address, contact_phone, contact_email, contact_person), certifying_bodies(name, code)')
            .in('status', ['Halal', 'halal', 'HALAL', 'Verified', 'verified', 'VERIFIED', 'For Renewal', 'for_renewal'])
            .or(`and(certifying_body_id.not.is.null,expiry_date.is.null),and(certifying_body_id.not.is.null,expiry_date.gte.${todayIso}),and(certificate_no.not.is.null,expiry_date.is.null),and(certificate_no.not.is.null,expiry_date.gte.${todayIso})`)
            .order('created_at', { ascending: false })
            .limit(500),
          supabase
            .from('products')
            .select('id, name, brand, category, status, image_url, created_at, expiry_date, certificate_no, certifying_body_id, source, source_url, admin_notes, manufacturers(name, address, contact_phone, contact_email, contact_person), certifying_bodies(name, code)')
            .in('name', CURATED_PRODUCT_NAMES)
            .in('status', ['Halal', 'halal', 'HALAL', 'Verified', 'verified', 'VERIFIED', 'For Renewal', 'for_renewal'])
            .or(`and(certifying_body_id.not.is.null,expiry_date.is.null),and(certifying_body_id.not.is.null,expiry_date.gte.${todayIso}),and(certificate_no.not.is.null,expiry_date.is.null),and(certificate_no.not.is.null,expiry_date.gte.${todayIso})`),
          supabase
            .from('establishments')
            .select('id, name, type, address, city, halal_status, halal_tier, expiry_date, certificate_number, logo_url, certificate_url, description, admin_notes, created_at, facebook_url, website_url, certifying_bodies(name, code)')
            .in('halal_status', ['verified', 'VERIFIED', 'halal_certified', 'Halal Certified', 'for_renewal', 'For Renewal'])
            .or(`expiry_date.is.null,expiry_date.gte.${todayIso}`)
            .order('created_at', { ascending: false })
            .limit(100),
        ]);

        if (isMounted) {
          if (prodRes.data) setAllProducts(prodRes.data);
          if (estRes.data) setAllEstablishments(estRes.data);
          if (recentProductsRes.data) {
            const featuredProductCandidates = [
              ...(featuredImageProductsRes.data || []),
              ...recentProductsRes.data,
            ];
            const uniqueProducts = [...new Map(featuredProductCandidates.map((product) => [product.id, product])).values()];
            setRecentProducts(selectFeaturedProducts(uniqueProducts));
          }
          if (recentEstablishmentsRes.data) {
            const approvedEstablishments = recentEstablishmentsRes.data.filter((establishment) => {
              const cfg = getStatusConfig(establishment);
              return (
                cfg.key !== 'needs_review' &&
                cfg.key !== 'rejected' &&
                cfg.key !== 'flagged' &&
                cfg.key !== 'suspended' &&
                cfg.key !== 'expired' &&
                cfg.key !== 'permanently_closed' &&
                cfg.key !== 'demolished' &&
                cfg.key !== 'relocated'
              );
            });
            const aldznisa = approvedEstablishments.find((e) => e.name.toLowerCase().includes('aldznisa'));
            const alHalal = approvedEstablishments.find((e) => e.name.toLowerCase().includes('al halal'));
            const andys = approvedEstablishments.find((e) => e.name.toLowerCase().includes('andy'));
            const antiens = approvedEstablishments.find((e) => e.name.toLowerCase().includes('antiens'));
            const bambas = approvedEstablishments.find((e) => e.name.toLowerCase().includes('bambas'));
            const bandit = approvedEstablishments.find((e) => e.name.toLowerCase().includes('bandit'));
            const bayTalMal = approvedEstablishments.find((e) => e.name.toLowerCase().includes('bay tal mal'));
            const chickNCow = approvedEstablishments.find((e) => e.name.toLowerCase().includes('chick n'));
            const rest = approvedEstablishments.filter((e) =>
              !e.name.toLowerCase().includes('aldznisa') &&
              !e.name.toLowerCase().includes('al halal') &&
              !e.name.toLowerCase().includes('andy') &&
              !e.name.toLowerCase().includes('antiens') &&
              !e.name.toLowerCase().includes('bambas') &&
              !e.name.toLowerCase().includes('bandit') &&
              !e.name.toLowerCase().includes('bay tal mal') &&
              !e.name.toLowerCase().includes('chick n')
            );
            const featuredWithPhotos = [aldznisa, alHalal, andys, antiens, bambas, bandit, bayTalMal, chickNCow].filter(Boolean);
            const combined = [...featuredWithPhotos, ...rest];
            setRecentEstablishments(combined.slice(0, 8));
          }
        }
      } catch (err) {
        console.warn('Failed to pre-fetch registry data for search:', err);
      } finally {
        if (isMounted) setIsLoadingRecentProducts(false);
      }
    };

    loadRegistryData();
    return () => {
      isMounted = false;
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  const handleSearch = (term) => {
    setSearchQuery(term);
    const q = term.trim();
    if (!q) {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      setSearchResults(null);
      return;
    }

    const qLower = q.toLowerCase();

    const matchedProducts = allProducts.filter((p) =>
      (p.name && p.name.toLowerCase().includes(qLower)) ||
      (p.brand && p.brand.toLowerCase().includes(qLower)) ||
      (p.category && p.category.toLowerCase().includes(qLower)) ||
      (p.certificate_no && p.certificate_no.toLowerCase().includes(qLower))
    );

    const matchedEstablishments = allEstablishments.filter((e) =>
      (e.name && e.name.toLowerCase().includes(qLower)) ||
      (e.address && e.address.toLowerCase().includes(qLower))
    );

    setSearchResults({
      products: matchedProducts,
      establishments: matchedEstablishments,
      totalCount: matchedProducts.length + matchedEstablishments.length,
    });

    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }

    searchDebounceRef.current = setTimeout(async () => {
      try {
        const safeQ = q.replace(/[,()'"%&|{}\s]+/g, '%').slice(0, 200).replace(/^%+|%+$/g, '');
        if (!safeQ) return;
        const [liveProdRes, liveEstRes] = await Promise.all([
          supabase
            .from('products')
            .select('id, name, brand, category, status, certificate_no')
            .or(`name.ilike.%${safeQ}%,brand.ilike.%${safeQ}%,category.ilike.%${safeQ}%,certificate_no.ilike.%${safeQ}%`)
            .not('status', 'in', '(REJECTED,rejected,PENDING_VERIFICATION,pending,needs_review,draft,Flagged,flagged,Suspended,suspended,Expired,expired,HARAM,haram)')
            .limit(25),
          supabase
            .from('establishments')
            .select('id, name, address, halal_status')
            .or(`name.ilike.%${safeQ}%,address.ilike.%${safeQ}%`)
            .not('halal_status', 'in', '(rejected,REJECTED,needs_review,pending,pending_review,flagged,suspended,expired,EXPIRED,permanently_closed,closed,demolished,relocated)')
            .limit(25),
        ]);

        const mergedProdsMap = new Map();
        matchedProducts.forEach(p => mergedProdsMap.set(p.id, p));
        (liveProdRes.data || []).forEach(p => mergedProdsMap.set(p.id, p));

        const mergedEstMap = new Map();
        matchedEstablishments.forEach(e => mergedEstMap.set(e.id, e));
        (liveEstRes.data || []).forEach(e => mergedEstMap.set(e.id, e));

        const finalProducts = Array.from(mergedProdsMap.values());
        const finalEstablishments = Array.from(mergedEstMap.values());

        setSearchResults({
          products: finalProducts,
          establishments: finalEstablishments,
          totalCount: finalProducts.length + finalEstablishments.length,
        });
      } catch (err) {
        console.warn('Live search error:', err);
      }
    }, 250);
  };

  return (
    <div
      ref={landingScrollRef}
      className="h-full max-h-[100dvh] overflow-y-auto overflow-x-hidden bg-[#F4F8F5] text-[#17251F] selection:bg-emerald-500 selection:text-white w-full max-w-full"
    >
      {/* Top Navigation Bar */}
      <header className="fixed top-0 inset-x-0 z-50 border-b border-[#DCE7E0] bg-white/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto flex items-center justify-between min-h-16 sm:min-h-[4.5rem] px-4 sm:px-6 lg:px-8 gap-4">
          {/* Brand Logo */}
          <button
            type="button"
            className="flex items-center gap-2 sm:gap-3 cursor-pointer group shrink-0 text-left"
            onClick={handleScrollToTop}
            title="Scroll back to top"
          >
            <img
              src="/halalverify-logo.png"
              alt="HalalVerify Logo"
              className="h-8 w-8 sm:h-9 sm:w-9 rounded-full border border-emerald-600/25 transition duration-200 group-hover:scale-105"
            />
            <div className="flex items-center gap-2">
              <span className="font-black text-sm sm:text-lg tracking-[0.12em] sm:tracking-[0.16em] text-[#17251F]">HALALVERIFY</span>
              <span className="hidden sm:inline border-l border-[#DCE7E0] pl-2.5 text-xs font-medium text-[#52645B]">
                Zamboanga City
              </span>
            </div>
          </button>

          {/* Centered Navigation Links */}
          <nav className="hidden lg:flex items-center gap-4 xl:gap-6 text-xs xl:text-sm font-medium whitespace-nowrap">
            <a
              href="#features"
              onClick={(e) => handleScrollToSection(e, 'features')}
              className={`transition-colors duration-150 whitespace-nowrap shrink-0 ${
                activeSection === 'features'
                  ? 'text-emerald-800 font-bold'
                  : 'text-[#52645B] hover:text-emerald-800'
              }`}
            >
              Features
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => handleScrollToSection(e, 'how-it-works')}
              className={`transition-colors duration-150 whitespace-nowrap shrink-0 ${
                activeSection === 'how-it-works'
                  ? 'text-emerald-800 font-bold'
                  : 'text-[#52645B] hover:text-emerald-800'
              }`}
            >
              How It Works
            </a>
            <a
              href="#certifiers"
              onClick={(e) => handleScrollToSection(e, 'certifiers')}
              className={`transition-colors duration-150 whitespace-nowrap shrink-0 ${
                activeSection === 'certifiers'
                  ? 'text-emerald-800 font-bold'
                  : 'text-[#52645B] hover:text-emerald-800'
              }`}
            >
              Certifiers
            </a>
            <button
              type="button"
              onClick={() => onViewChange('products')}
              className="text-[#52645B] hover:text-emerald-800 transition-colors duration-150 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Catalog
            </button>
            <button
              type="button"
              onClick={() => onViewChange('map')}
              className="text-[#52645B] hover:text-emerald-800 transition-colors duration-150 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Map
            </button>
          </nav>

          {/* Right Action Buttons */}
          <div className="hidden lg:flex items-center gap-2 xl:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenContribution('establishment')}
              className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-[#EAF3ED] px-3 xl:px-3.5 py-1.5 min-h-9 text-xs xl:text-sm font-semibold text-emerald-800 hover:bg-emerald-100 hover:border-emerald-300 hover:text-emerald-900 transition active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
              title="Add an establishment or food place"
            >
              <Plus size={14} strokeWidth={2.5} className="text-emerald-800" />
              <span>Add a Place</span>
            </button>

            {userRole ? (
              <button
                type="button"
                onClick={() => onViewChange('dashboard')}
                className="flex items-center gap-1.5 xl:gap-2 rounded-xl bg-white hover:bg-[#EAF3ED] border border-[#DCE7E0] min-h-9 py-1.5 px-3.5 xl:px-4 text-xs xl:text-sm font-semibold text-[#17251F] transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LayoutDashboard size={15} className="text-emerald-700" />
                <span>Dashboard</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onViewChange('login')}
                className="flex items-center gap-1.5 rounded-xl border border-[#DCE7E0] bg-white hover:bg-[#EAF3ED] text-[#3E5047] hover:text-[#17251F] min-h-9 py-1.5 px-3 xl:px-3.5 text-xs xl:text-sm font-semibold transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn size={15} className="text-[#3E5047]" />
                <span>Sign In</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onViewChange('scanner')}
              className="flex items-center gap-1.5 xl:gap-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 min-h-9 py-1.5 px-3.5 xl:px-4 text-xs xl:text-sm font-bold text-white shadow-sm transition active:scale-[0.99] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera size={15} />
              <span>Start Scanning</span>
            </button>
          </div>

          <div className="flex items-center gap-2 lg:hidden">
            {!isMobileMenuOpen && (
              <button
                type="button"
                onClick={() => onViewChange('scanner')}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition active:scale-95 cursor-pointer"
                aria-label="Quick launch scanner"
              >
                <Camera size={14} />
                <span>Scan</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsMobileMenuOpen((prev) => !prev)}
              className="p-2 rounded-xl text-[#52645B] hover:text-[#17251F] hover:bg-[#EAF3ED] transition focus:outline-none cursor-pointer"
              aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            >
              {isMobileMenuOpen ? <X size={22} className="text-emerald-700" /> : <Menu size={22} />}
            </button>
          </div>
        </div>

        {isMobileMenuOpen && (
          <>
            <div
              className="fixed inset-0 top-16 sm:top-20 bg-slate-950/35 z-40 lg:hidden transition-opacity"
              onClick={() => setIsMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-50 lg:hidden border-t border-[#DCE7E0] bg-white animate-in slide-in-from-top-3 duration-200 shadow-xl max-h-[calc(100dvh-4.5rem)] overflow-y-auto">
              <div className="px-4 py-3.5 space-y-3">
                {/* Group 1: EXPLORE */}
                <div className="space-y-1">
                  <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#52645B] select-none">
                    Explore
                  </p>
                  <nav className="flex flex-col space-y-0.5 text-sm font-medium">
                    <a
                      href="#features"
                      onClick={(e) => handleScrollToSection(e, 'features')}
                      className={`flex items-center justify-between px-3 py-2.5 rounded-xl transition ${
                        activeSection === 'features'
                          ? 'bg-[#EAF3ED] text-emerald-800 font-bold border border-emerald-200'
                          : 'text-[#52645B] hover:text-[#17251F] hover:bg-[#F4F8F5] font-medium'
                      }`}
                    >
                      <span className="text-sm">Features</span>
                      <ChevronRight size={14} className="text-[#52645B]" />
                    </a>
                    <a
                      href="#how-it-works"
                      onClick={(e) => handleScrollToSection(e, 'how-it-works')}
                      className={`flex items-center justify-between px-3 py-2.5 rounded-xl transition ${
                        activeSection === 'how-it-works'
                          ? 'bg-[#EAF3ED] text-emerald-800 font-bold border border-emerald-200'
                          : 'text-[#52645B] hover:text-[#17251F] hover:bg-[#F4F8F5] font-medium'
                      }`}
                    >
                      <span className="text-sm">How It Works</span>
                      <ChevronRight size={14} className="text-[#52645B]" />
                    </a>
                    <a
                      href="#certifiers"
                      onClick={(e) => handleScrollToSection(e, 'certifiers')}
                      className={`flex items-center justify-between px-3 py-2.5 rounded-xl transition ${
                        activeSection === 'certifiers'
                          ? 'bg-[#EAF3ED] text-emerald-800 font-bold border border-emerald-200'
                          : 'text-[#52645B] hover:text-[#17251F] hover:bg-[#F4F8F5] font-medium'
                      }`}
                    >
                      <span className="text-sm">Certifiers</span>
                      <ChevronRight size={14} className="text-[#52645B]" />
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        onViewChange('products');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[#52645B] hover:text-[#17251F] hover:bg-[#F4F8F5] transition text-left cursor-pointer font-medium"
                    >
                      <span className="text-sm">Product Catalog</span>
                      <ChevronRight size={14} className="text-[#52645B]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        onViewChange('map');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[#52645B] hover:text-[#17251F] hover:bg-[#F4F8F5] transition text-left cursor-pointer font-medium"
                    >
                      <span className="text-sm">Establishments Map</span>
                      <ChevronRight size={14} className="text-[#52645B]" />
                    </button>
                  </nav>
                </div>

                {/* Group 2: CONTRIBUTE */}
                <div className="pt-2 border-t border-[#DCE7E0]">
                  <p className="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#52645B] select-none">
                    Contribute
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      handleOpenContribution('establishment');
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#EAF3ED] border border-emerald-200 text-left text-emerald-800 hover:bg-emerald-100 hover:border-emerald-300 transition cursor-pointer active:scale-[0.99] group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <Plus size={15} strokeWidth={2.5} />
                      </div>
                      <div className="min-w-0">
                        <span className="block text-xs sm:text-sm font-bold text-emerald-900 truncate">
                          Submit Establishment / Product
                        </span>
                        <span className="block text-[11px] text-emerald-700/80 truncate">
                          Add a dining spot or packaged item
                        </span>
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-emerald-700 shrink-0" />
                  </button>
                </div>

                {/* Group 3: QUICK ACTIONS */}
                <div className="pt-2 border-t border-[#DCE7E0] space-y-2">
                  <p className="px-2 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[#52645B] select-none">
                    Account
                  </p>

                  {userRole ? (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        onViewChange('dashboard');
                      }}
                      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white hover:bg-[#EAF3ED] border border-[#DCE7E0] text-[#17251F] font-semibold text-xs sm:text-sm transition active:scale-[0.98] cursor-pointer"
                    >
                      <LayoutDashboard size={15} className="text-emerald-700 shrink-0" />
                      <span>Open Dashboard</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        onViewChange('login');
                      }}
                      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white hover:bg-[#EAF3ED] border border-[#DCE7E0] text-[#17251F] font-semibold text-xs sm:text-sm transition active:scale-[0.98] cursor-pointer"
                    >
                      <span>Sign In / Register</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </header>

      {/* Hero Section */}
      <section
        className="landing-hero-background relative border-b border-[#DCE7E0] pt-24 pb-12 sm:pt-28 sm:pb-20 overflow-hidden"
        style={{
          '--hero-food-image': "url('/hero-background/hero-food-bg.png')",
        }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="text-center max-w-3xl sm:max-w-4xl mx-auto">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-800 mb-3 sm:mb-4">
              Zamboanga City &middot; Halal Label &amp; Dining Directory
            </p>

            <h1 className="text-[clamp(1.875rem,1.25rem+2.5vw,3.375rem)] font-extrabold tracking-tight text-[#17251F] leading-[1.15] text-balance max-w-3xl mx-auto">
              Check Halal Labels &amp; Venues in{' '}
              <span className="text-emerald-800">Zamboanga City.</span>
            </h1>

            <p className="mt-4 sm:mt-5 text-sm sm:text-base md:text-lg text-[#3E5047] leading-relaxed text-pretty max-w-[60ch] mx-auto">
              Scan packaged food ingredients and E-numbers, recognize accredited Halal seals, and find verified dining spots across Zamboanga City.
            </p>

            {/* Interactive Search Interface */}
            <div className="mt-6 sm:mt-8 max-w-2xl mx-auto text-left">
              <div className="relative">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => handleSearch(e.target.value)}
                  aria-label="Search products, brands, or verified establishments"
                  placeholder="Search products, brands, or Halal venues..."
                  className="w-full rounded-xl sm:rounded-2xl border border-[#DCE7E0] bg-white py-3 pl-4 pr-20 sm:py-3.5 sm:pl-4 sm:pr-24 text-sm sm:text-base text-[#17251F] placeholder:text-[#52645B]/70 outline-none transition duration-200 hover:border-emerald-300 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15 shadow-xl"
                />
                <button
                  type="button"
                  onClick={() => handleSearch(searchQuery)}
                  className={`absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-emerald-700 transition hover:bg-[#EAF3ED] hover:text-emerald-900 ${searchQuery ? 'right-10 sm:right-12' : ''}`}
                  aria-label="Search"
                  title="Search"
                >
                  <Search size={18} />
                </button>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => { setSearchQuery(''); setSearchResults(null); }}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#52645B] hover:text-[#17251F] p-1 rounded-lg transition cursor-pointer"
                    title="Clear search"
                  >
                    <X size={18} />
                  </button>
                )}
              </div>

              {searchQuery.trim() && searchResults && (
                <div className="mt-3">
                  {searchResults.totalCount > 0 ? (
                    <div className="rounded-2xl border border-[#DCE7E0] bg-white p-4 shadow-2xl space-y-2.5 max-h-80 overflow-y-auto">
                      <div className="flex items-center justify-between text-xs text-[#52645B] border-b border-[#DCE7E0] pb-2">
                        <span>Found {searchResults.totalCount} matching record(s)</span>
                        <button
                          onClick={() => onViewChange('products', { searchQuery })}
                          className="text-emerald-800 hover:underline font-semibold cursor-pointer"
                        >
                          View In Catalog &rarr;
                        </button>
                      </div>

                      {searchResults.products.map(p => (
                        <div
                          key={p.id}
                          onClick={() => onViewChange('products', { searchQuery: p.name })}
                          className="flex items-center justify-between p-2.5 rounded-xl bg-white hover:bg-[#F4F8F5] cursor-pointer border border-[#DCE7E0] transition"
                        >
                          <div className="flex items-center gap-2.5">
                            <Package size={18} className="text-emerald-700 shrink-0" />
                            <div>
                              <p className="text-xs sm:text-sm font-bold text-[#17251F]">{p.name}</p>
                              <p className="text-[11px] text-[#52645B]">{p.brand} &bull; {p.category}</p>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#EAF3ED] text-emerald-800 border border-emerald-200">
                            {p.status || 'Status Unconfirmed'}
                          </span>
                        </div>
                      ))}

                      {searchResults.establishments.map(e => (
                        <button
                          type="button"
                          key={e.id}
                          onClick={() => onViewChange('map', { searchQuery: e.name })}
                          className="w-full text-left flex items-center justify-between p-2.5 rounded-xl bg-white hover:bg-[#F4F8F5] cursor-pointer border border-[#DCE7E0] transition"
                        >
                          <div className="flex items-center gap-2.5">
                            <Building2 size={18} className="text-teal-700 shrink-0" />
                            <div>
                              <p className="text-xs sm:text-sm font-bold text-[#17251F]">{e.name}</p>
                              <p className="text-[11px] text-[#52645B]">{e.address}</p>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-teal-50 text-teal-800 border border-teal-200">
                            {getStatusConfig(e).label}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-2xl text-center space-y-3">
                      <div className="w-12 h-12 rounded-full bg-[#EAF3ED] border border-emerald-200 flex items-center justify-center text-emerald-700 mx-auto">
                        <Camera size={22} />
                      </div>
                      <h3 className="text-base sm:text-lg font-bold text-[#17251F]">
                        Product or Establishment not found. Scan package to verify.
                      </h3>
                      <p className="text-xs sm:text-sm text-[#52645B] max-w-md mx-auto leading-relaxed">
                        &quot;{searchQuery}&quot; was not found in the verified database. Use the visual scanner to inspect the package label, detect certifying seals, and parse ingredients.
                      </p>
                      <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                        <button
                          onClick={() => onViewChange('scanner')}
                          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs sm:text-sm shadow-lg shadow-emerald-900/20 transition transform hover:-translate-y-0.5 active:translate-y-0 duration-150 cursor-pointer"
                        >
                          <Camera size={18} />
                          <span>Scan Package with Camera</span>
                        </button>
                        <button
                          onClick={() => handleOpenContribution('establishment')}
                          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white hover:bg-[#EAF3ED] text-[#17251F] font-semibold text-xs sm:text-sm border border-[#DCE7E0] transition cursor-pointer"
                        >
                          <Building2 size={16} className="text-teal-700" />
                          <span>Submit to Registry</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {!searchQuery.trim() && (
              <>
                <div className="mt-6 sm:mt-8 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 sm:gap-4 max-w-md sm:max-w-none mx-auto">
                  <button
                    onClick={() => onViewChange('scanner')}
                    className="min-h-11 sm:min-h-12 py-2.5 px-6 sm:px-7 rounded-xl bg-emerald-700 hover:bg-emerald-800 font-bold text-white text-sm sm:text-base shadow-sm transition duration-150 active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Camera size={19} className="shrink-0" />
                    <span>Launch Scanner</span>
                  </button>

                  <button
                    onClick={() => onViewChange('products')}
                    className="min-h-11 sm:min-h-12 py-2.5 px-5 sm:px-6 rounded-xl bg-white hover:bg-[#EAF3ED] border border-[#DCE7E0] hover:border-emerald-300 font-semibold text-[#17251F] text-sm sm:text-base transition duration-150 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Package size={18} className="shrink-0 text-[#52645B]" />
                    <span>Browse Products</span>
                  </button>

                  <button
                    onClick={() => onViewChange('map')}
                    className="min-h-11 sm:min-h-12 py-2.5 px-5 sm:px-6 rounded-xl bg-white hover:bg-[#EAF3ED] border border-[#DCE7E0] hover:border-emerald-300 font-semibold text-[#17251F] text-sm sm:text-base transition duration-150 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <MapPin size={18} className="shrink-0 text-emerald-700" />
                    <span>Establishments Map</span>
                  </button>
                </div>

                <p className="mt-4 text-xs sm:text-sm text-[#3E5047] font-medium">
                  No account required for scanning and searches.
                </p>
              </>
            )}
          </div>

        </div>
      </section>

      <section className="bg-white px-4 py-10 sm:py-14 border-b border-[#DCE7E0]">
        <div className="max-w-7xl mx-auto">
          <div className="mb-5 sm:mb-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-800">Certified products from the registry</p>
              <h2 className="mt-1 text-xl sm:text-2xl font-extrabold text-[#17251F]">Verified Halal Products</h2>
            </div>
            <div className="flex items-center justify-end gap-2">
              {recentProducts.length > 1 && (
                <div className="flex items-center gap-1.5" role="group" aria-label="Product carousel controls">
                  <button
                    type="button"
                    onClick={() => scrollRecentProducts(-1)}
                    aria-label="Previous products"
                    title="Previous products"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#DCE7E0] bg-white text-emerald-800 shadow-2xs transition hover:border-emerald-300 hover:bg-[#F4F8F5] active:scale-95 cursor-pointer"
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollRecentProducts(1)}
                    aria-label="Next products"
                    title="Next products"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#DCE7E0] bg-white text-emerald-800 shadow-2xs transition hover:border-emerald-300 hover:bg-[#F4F8F5] active:scale-95 cursor-pointer"
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => onViewChange('products')}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#DCE7E0] bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-[#17251F] transition hover:border-emerald-300 hover:bg-[#F4F8F5]"
              >
                View all <ChevronRight size={15} />
              </button>
            </div>
          </div>

          {isLoadingRecentProducts && recentProducts.length === 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 sm:gap-4" aria-label="Loading recently added products">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="overflow-hidden rounded-lg border border-[#DCE7E0] bg-white animate-pulse">
                  <div className="aspect-[4/3] bg-slate-100" />
                  <div className="space-y-2 p-4">
                    <div className="h-3 w-24 rounded bg-slate-100" />
                    <div className="h-4 w-3/4 rounded bg-slate-200" />
                    <div className="h-3 w-1/2 rounded bg-emerald-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : recentProducts.length > 0 ? (
            <div className="relative">
              <div
                ref={recentProductsScrollRef}
                onPointerDown={() => { recentProductsPauseUntilRef.current = Date.now() + 6000; }}
                onScroll={handleRecentProductsScroll}
                className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth pb-3 sm:gap-4"
                aria-label="Recently added products"
              >
                {recentProductsDisplay.map((product) => {
                  return (
                    <article
                      key={product.id}
                      data-recent-product-card
                      aria-hidden={product._isClone ? 'true' : undefined}
                      tabIndex={product._isClone ? -1 : undefined}
                      className="w-[84%] shrink-0 snap-start overflow-hidden rounded-lg border border-[#DCE7E0] bg-white sm:w-[calc((100%_-_1rem)/2)] lg:w-[calc((100%_-_2rem)/3)]"
                    >
                      <ProductImage product={product} />
                      <div className="flex min-h-32 flex-col p-3 sm:p-4">
                        <p className="text-[11px] font-semibold text-[#52645B]">
                          {product.brand || product.certifying_bodies?.name || product.category || 'Certified product'}
                        </p>
                        <h3 className="mt-1 line-clamp-2 text-sm font-bold text-[#17251F]">{product.name}</h3>
                        <p className="mt-1 text-[10px] font-semibold text-emerald-800">
                          {product.certifying_bodies?.name || (product.certificate_no ? `Certificate ${product.certificate_no}` : 'Registry entry')}
                        </p>
                        <button
                          type="button"
                          onClick={() => setSelectedRecentProduct(product)}
                          className="mt-auto self-start pt-3 text-xs font-bold text-emerald-800 hover:text-emerald-950"
                        >
                          See details <span aria-hidden="true">&rarr;</span>
                        </button>
                      </div>
                    </article>
                  );
                })}

              </div>
              <div className="mt-3 flex justify-center gap-2" role="group" aria-label="Choose a product">
                {recentProducts.map((product, index) => {
                  const isHiddenOnTablet = index > Math.max(0, recentProducts.length - 2);
                  const isHiddenOnDesktop = index > Math.max(0, recentProducts.length - 3);
                  const responsiveDotClass = isHiddenOnTablet
                    ? 'sm:hidden'
                    : isHiddenOnDesktop
                      ? 'lg:hidden'
                      : '';

                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => scrollToRecentProduct(index)}
                      aria-label={`Go to product ${index + 1}: ${product.name}`}
                      aria-current={activeRecentProductIndex === index ? 'true' : undefined}
                      className={`h-2.5 w-2.5 rounded-full transition-colors cursor-pointer ${responsiveDotClass} ${
                        activeRecentProductIndex === index
                          ? 'bg-emerald-700'
                          : 'bg-emerald-900/20 hover:bg-emerald-700/50'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-[#DCE7E0] bg-white p-5 text-sm text-[#52645B]">
              Recently added products will appear here.
            </p>
          )}
        </div>
      </section>

      <section className="bg-[#F4F8F5] px-4 py-10 sm:py-14 border-b border-[#DCE7E0]">
        <div className="max-w-7xl mx-auto">
          <div className="mb-5 sm:mb-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-800">Verified local places</p>
              <h2 className="mt-1 text-xl sm:text-2xl font-extrabold text-[#17251F]">Recently Added Establishments</h2>
              <p className="mt-1 text-xs sm:text-sm text-[#52645B]">
                Showing featured dining spots from {allEstablishments.length > 0 ? `${allEstablishments.length} ` : ''}verified and community-listed establishments across Zamboanga City.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              {recentEstablishments.length > 1 && (
                <div className="flex items-center gap-1.5" role="group" aria-label="Verified establishment carousel controls">
                  <button
                    type="button"
                    onClick={() => scrollRecentEstablishments(-1)}
                    aria-label="Previous establishments"
                    title="Previous establishments"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#DCE7E0] bg-white text-emerald-800 shadow-2xs transition hover:border-emerald-300 hover:bg-[#F4F8F5] active:scale-95 cursor-pointer"
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollRecentEstablishments(1)}
                    aria-label="Next establishments"
                    title="Next establishments"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#DCE7E0] bg-white text-emerald-800 shadow-2xs transition hover:border-emerald-300 hover:bg-[#F4F8F5] active:scale-95 cursor-pointer"
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => onViewChange('map')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#DCE7E0] bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-[#17251F] transition hover:border-emerald-300 hover:bg-[#F4F8F5]"
              >
                View all on map <ArrowRight size={15} />
              </button>
            </div>
          </div>

          {recentEstablishments.length > 0 ? (
            <div className="relative">
              <div
                ref={recentEstablishmentsScrollRef}
                onPointerDown={() => { recentEstablishmentsPauseUntilRef.current = Date.now() + 6000; }}
                onScroll={handleRecentEstablishmentsScroll}
                className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth pb-3 sm:gap-4"
                aria-label="Recently added verified establishments"
              >
                {recentEstablishmentsDisplay.map((establishment) => {
                  const imageUrl = getEstablishmentImageUrl(establishment);

                  return (
                    <article
                      key={establishment.id}
                      data-recent-establishment-card
                      aria-hidden={establishment._isClone ? 'true' : undefined}
                      tabIndex={establishment._isClone ? -1 : undefined}
                      className="flex min-h-[220px] w-[84%] shrink-0 snap-start flex-col overflow-hidden rounded-lg border border-[#DCE7E0] bg-white sm:w-[calc((100%_-_1rem)/2)] lg:w-[calc((100%_-_2rem)/3)]"
                    >
                      <div className="relative aspect-[4/3] bg-[#F4F8F5] overflow-hidden">
                        <div className="absolute inset-0 flex items-center justify-center text-emerald-700/50">
                          <Building2 size={38} strokeWidth={1.5} />
                        </div>
                        {imageUrl && (
                          <img
                            src={imageUrl}
                            alt={`${establishment.name} photo or logo`}
                            loading="lazy"
                            onError={(event) => event.currentTarget.classList.add('hidden')}
                            className={`absolute inset-0 h-full w-full ${imageUrl.includes('/logos/') ? 'object-contain p-4' : 'object-cover'}`}
                          />
                        )}
                      </div>

                      <div className="flex min-h-[220px] flex-1 flex-col p-4 sm:p-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-[#52645B]">
                              {establishment.type || 'Establishment'}
                            </p>
                            <h3 className="mt-1 line-clamp-2 text-sm font-bold text-[#17251F] sm:text-base">
                              {establishment.name}
                            </h3>
                          </div>
                          <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-bold ${
                            getStatusConfig(establishment).badgeBg || 'border-emerald-200 bg-[#EAF3ED] text-emerald-800'
                          }`}>
                            {getEstablishmentTierLabel(establishment)}
                          </span>
                        </div>

                        <div className="mt-4 space-y-2 text-xs text-[#52645B]">
                          <p className="flex items-start gap-2">
                            <MapPin size={14} className="mt-0.5 shrink-0 text-emerald-700" />
                            <span className="line-clamp-2">
                              {[
                                establishment.address,
                                establishment.city && !establishment.address?.toLowerCase().includes(establishment.city.toLowerCase())
                                  ? establishment.city
                                  : null,
                              ].filter(Boolean).join(', ') || 'Address not provided'}
                            </span>
                          </p>
                          <p className="flex items-start gap-2">
                            <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-700" />
                            <span className="line-clamp-2">
                              {establishment.certifying_bodies?.name || establishment.certifying_bodies?.code || 'Certifying body not listed'}
                              {establishment.expiry_date && ` · Valid until ${establishment.expiry_date}`}
                            </span>
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => onViewChange('map', { searchQuery: establishment.name })}
                          className="mt-auto inline-flex items-center gap-1.5 self-start pt-4 text-xs font-bold text-emerald-800 transition hover:text-emerald-950"
                        >
                          <MapPin size={14} /> View on map
                        </button>
                      </div>
                    </article>
                  );
                })}

              </div>
              <div className="mt-3 flex justify-center gap-2" role="group" aria-label="Choose an establishment">
                {recentEstablishments.map((establishment, index) => {
                  const isHiddenOnTablet = index > Math.max(0, recentEstablishments.length - 2);
                  const isHiddenOnDesktop = index > Math.max(0, recentEstablishments.length - 3);
                  const responsiveDotClass = isHiddenOnTablet
                    ? 'sm:hidden'
                    : isHiddenOnDesktop
                      ? 'lg:hidden'
                      : '';

                  return (
                    <button
                      key={establishment.id}
                      type="button"
                      onClick={() => scrollToRecentEstablishment(index)}
                      aria-label={`Go to establishment ${index + 1}: ${establishment.name}`}
                      aria-current={activeRecentEstablishmentIndex === index ? 'true' : undefined}
                      className={`h-2.5 w-2.5 rounded-full transition-colors cursor-pointer ${responsiveDotClass} ${
                        activeRecentEstablishmentIndex === index
                          ? 'bg-emerald-700'
                          : 'bg-emerald-900/20 hover:bg-emerald-700/50'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-[#DCE7E0] bg-white p-5 text-sm text-[#52645B]">
              Verified establishments will appear here when available.
            </p>
          )}
        </div>
      </section>

      <section
        id="how-it-works"
        className="relative bg-white px-4 py-12 sm:py-16 border-b border-[#DCE7E0] scroll-mt-16 sm:scroll-mt-20"
      >
        {/* Authentic Light-Mode Scan Walkthrough Preview */}
        <div className="max-w-5xl mx-auto">
          <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-800">
                Sample Packaging Scan
              </p>
              <h2 className="mt-1 text-xl sm:text-2xl font-extrabold text-[#17251F]">
                How a Label Check Works
              </h2>
            </div>
            <p className="text-xs font-medium text-[#52645B]">
              YOLOv8-Nano Seal Detector &middot; Gemini Vision OCR
            </p>
          </div>

          <div className="rounded-2xl border border-[#DCE7E0] bg-[#F4F8F5] p-4 sm:p-6">
            <div
              className="grid grid-cols-1 md:grid-cols-3 gap-4 text-left"
              onMouseLeave={() => setScanStepPaused(false)}
            >
              {/* Step 1: Capture & OCR */}
              <div
                onMouseEnter={() => {
                  setActiveScanStep(0);
                  setScanStepPaused(true);
                }}
                className={getScanStepCardClass(0)}
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-[#52645B] mb-2">
                    <span className="font-bold uppercase tracking-wider text-emerald-800">01 &middot; Capture</span>
                    <Camera size={15} className="text-emerald-700" aria-hidden="true" />
                  </div>
                  <h3 className="font-bold text-[#17251F] text-sm">Seal &amp; Ingredient OCR</h3>
                  <p className="mt-1 text-xs text-[#52645B] leading-relaxed">
                    Reads printed ingredient lists, E-numbers, and front-pack Halal seals from a phone photo.
                  </p>
                </div>
                <div className="mt-4 rounded-lg border border-[#DCE7E0] bg-[#F4F8F5] p-3 text-xs text-[#17251F] leading-relaxed">
                  <span className="block text-[11px] font-semibold text-[#52645B] mb-1">Extracted Ingredients</span>
                  Wheat flour, water, salt, yeast, vegetable oil, vitamin B1.
                </div>
              </div>

              {/* Step 2: Screening */}
              <div
                onMouseEnter={() => {
                  setActiveScanStep(1);
                  setScanStepPaused(true);
                }}
                className={getScanStepCardClass(1)}
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-[#52645B] mb-2">
                    <span className="font-bold uppercase tracking-wider text-emerald-800">02 &middot; Screen</span>
                    <ShieldCheck size={15} className="text-emerald-700" aria-hidden="true" />
                  </div>
                  <h3 className="font-bold text-[#17251F] text-sm">Additive &amp; Seal Check</h3>
                  <p className="mt-1 text-xs text-[#52645B] leading-relaxed">
                    Cross-references parsed ingredients against 135 curated additives and 19 accredited HCB marks.
                  </p>
                </div>
                <dl className="mt-4 rounded-lg border border-[#DCE7E0] bg-[#F4F8F5] p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#52645B]">Prohibited / Doubtful</dt>
                    <dd className="font-semibold text-[#17251F]">0 Haram &middot; 0 Doubtful</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-[#DCE7E0] pt-1.5">
                    <dt className="text-[#52645B]">Detected Seal</dt>
                    <dd className="font-semibold text-emerald-800">HDIP Philippines</dd>
                  </div>
                </dl>
              </div>

              {/* Step 3: Advisory Verdict */}
              <div
                onMouseEnter={() => {
                  setActiveScanStep(2);
                  setScanStepPaused(true);
                }}
                className={getScanStepCardClass(2, true)}
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-emerald-800 mb-2">
                    <span className="font-bold uppercase tracking-wider">03 &middot; Verdict</span>
                    <CheckCircle2 size={15} className="text-emerald-700" aria-hidden="true" />
                  </div>
                  <h3 className="font-bold text-[#17251F] text-sm">Advisory Result</h3>
                  <p className="mt-1 text-xs text-[#3E5047] leading-relaxed">
                    Displays a clear screening verdict with certifying body details and an advisory notice.
                  </p>
                </div>
                <div className="mt-4 rounded-lg border border-emerald-300 bg-white p-3">
                  <div className="flex items-center gap-2 text-emerald-800">
                    <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
                    <span className="text-xs font-bold">No Prohibited Additives Found</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#52645B]">
                    Advisory check only &middot; Confirm active HCB certification on package.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-[#DCE7E0] pt-4">
              <p className="text-xs text-[#52645B]">
                Automatically switches to server-side RapidOCR failover if cloud OCR is unavailable.
              </p>
              <button
                type="button"
                onClick={() => onViewChange('scanner')}
                className="inline-flex items-center justify-center gap-1.5 self-start sm:self-auto rounded-lg bg-emerald-700 hover:bg-emerald-800 px-3.5 py-2 text-xs font-bold text-white transition cursor-pointer shrink-0"
              >
                <span>Try Live Scanner</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </section>

      <LandingMarketingSections
        onViewChange={onViewChange}
        onScrollToTop={handleScrollToTop}
        userRole={userRole}
      />

      <ContributionModal
        isOpen={showContributionModal}
        onClose={() => setShowContributionModal(false)}
        initialTab={initialContributionTab}
        onSubmitted={() => {}}
      />

      <AuthPromptModal
        isOpen={showAuthPrompt}
        onClose={() => setShowAuthPrompt(false)}
        onNavigate={(v) => onViewChange(v)}
        actionTitle="Contribute to Registry"
      />

      <ProductCardDetail
        product={selectedRecentProduct}
        onClose={() => setSelectedRecentProduct(null)}
      />
    </div>
  );
}
