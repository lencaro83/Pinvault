import React, { useEffect, useState } from 'react';
import {
  Anchor,
  Castle,
  Compass,
  Crown,
  Flame,
  Heart,
  KeyRound,
  Lamp,
  Leaf,
  Mountain,
  Music2,
  Shield,
  Sparkles,
  Star,
  Waves,
  Zap,
} from 'lucide-react';
import type { DisneyPin, PinEmblemSpec } from '../types/pin';

const METAL_GRADIENTS: Record<PinEmblemSpec['metal'], [string, string, string]> = {
  gold: ['#F7E09E', '#CFA042', '#755315'],
  silver: ['#F6F8FA', '#B8C1CC', '#5D6673'],
  bronze: ['#E9BE8F', '#9D6A38', '#4F3014'],
  rosegold: ['#F8D5CC', '#CA8476', '#76433A'],
  blacknickel: ['#9AA3B2', '#474F5E', '#1B1E24'],
};

const MOTIF_ICON_MAP = {
  star: Star,
  crown: Crown,
  compass: Compass,
  anchor: Anchor,
  lantern: Lamp,
  spark: Sparkles,
  wave: Waves,
  mountain: Mountain,
  flame: Flame,
  leaf: Leaf,
  music: Music2,
  bolt: Zap,
  mask: Shield,
  key: KeyRound,
  heart: Heart,
  castle: Castle,
};

const SHAPES: PinEmblemSpec['shape'][] = [
  'shield',
  'circle',
  'hex',
  'diamond',
  'stamp',
  'ticket',
  'arch',
  'castle',
  'badge',
];

const MOTIFS: PinEmblemSpec['motif'][] = [
  'star',
  'crown',
  'compass',
  'anchor',
  'lantern',
  'spark',
  'wave',
  'mountain',
  'flame',
  'leaf',
  'music',
  'bolt',
  'mask',
  'key',
  'heart',
  'castle',
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function inferVisualTraits(pin: DisneyPin, base: PinEmblemSpec): { shape: PinEmblemSpec['shape']; motif: PinEmblemSpec['motif'] } {
  const hay = `${pin.title} ${pin.movieOrShow} ${pin.attraction} ${pin.cruiseLine} ${pin.setName}`.toLowerCase();
  let shape = base.shape;
  let motif = base.motif;

  if (shape === 'shield' && motif === 'star') {
    const h = hashString(pin.id || pin.title);
    if (hay.includes('cruise') || hay.includes('castaway') || hay.includes('wish') || hay.includes('treasure') || hay.includes('fantasy')) {
      shape = 'circle';
      motif = 'anchor';
    } else if (hay.includes('castle') || hay.includes('kingdom') || hay.includes('princess')) {
      shape = 'castle';
      motif = 'crown';
    } else if (hay.includes('ticket') || hay.includes('admit') || hay.includes('opening')) {
      shape = 'ticket';
      motif = 'star';
    } else if (hay.includes('stamp') || hay.includes('poster') || hay.includes('window')) {
      shape = 'stamp';
      motif = 'spark';
    } else if (hay.includes('star wars') || hay.includes('mandalorian') || hay.includes('marvel') || hay.includes('avengers') || hay.includes('loki')) {
      shape = 'hex';
      motif = 'bolt';
    } else if (hay.includes('tangled') || hay.includes('rapunzel') || hay.includes('aladdin')) {
      shape = 'arch';
      motif = 'lantern';
    } else if (hay.includes('moana') || hay.includes('ariel') || hay.includes('mermaid') || hay.includes('nemo') || hay.includes('stitch')) {
      shape = 'circle';
      motif = 'wave';
    } else if (hay.includes('haunted') || hay.includes('villains') || hay.includes('maleficent') || hay.includes('hades')) {
      shape = 'diamond';
      motif = 'flame';
    } else if (hay.includes('animal') || hay.includes('avatar') || hay.includes('pandora') || hay.includes('lion') || hay.includes('tinker')) {
      shape = 'badge';
      motif = 'leaf';
    } else {
      shape = SHAPES[h % SHAPES.length];
      motif = MOTIFS[(h >> 4) % MOTIFS.length];
    }
  }

  return { shape, motif };
}

interface PinVisualProps {
  pin: DisneyPin;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const PinVisual: React.FC<PinVisualProps> = ({ pin, className = '', size = 'md' }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [pin.id, pin.imageUrl]);

  const imgPad = size === 'sm' ? 'p-1' : size === 'lg' ? 'p-3' : 'p-2';

  if (pin.imageUrl && !imgError) {
    return (
      <div className={`relative flex items-center justify-center overflow-visible bg-transparent ${imgPad} ${className}`}>
        <img
          src={pin.imageUrl}
          alt={pin.title}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full rounded-xl object-contain drop-shadow-[0_12px_18px_rgba(2,7,18,0.72)] transition-transform duration-300 group-hover:scale-[1.06]"
          loading="lazy"
        />
      </div>
    );
  }

  const baseEmblem: PinEmblemSpec = pin.emblem ?? {
    shape: pin.category === 'official' ? 'shield' : 'hex',
    metal: pin.category === 'official' ? 'gold' : 'silver',
    primaryColor: '#252B36',
    secondaryColor: '#D4A853',
    accentColor: '#F2F3F5',
    monogram: pin.title.slice(0, 2).toUpperCase(),
    sublabel: pin.category === 'official' ? 'OFFICIAL' : '3RD PARTY',
    motif: 'star',
  };

  const { shape, motif } = inferVisualTraits(pin, baseEmblem);
  const [mLight, mMid, mDark] = METAL_GRADIENTS[baseEmblem.metal];
  const MotifIcon = MOTIF_ICON_MAP[motif] ?? Star;
  const safeId = pin.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `pv-metal-${safeId}`;
  const bgId = `pv-enamel-${safeId}`;
  const glossId = `pv-gloss-${safeId}`;

  const shapePath: Record<PinEmblemSpec['shape'], string> = {
    shield: 'M50 8 L86 22 L80 62 L50 92 L20 62 L14 22 Z',
    circle: 'M50 8 A42 42 0 1 0 50 92 A42 42 0 1 0 50 8 Z',
    hex: 'M50 7 L86 28 L86 72 L50 93 L14 72 L14 28 Z',
    diamond: 'M50 6 L92 50 L50 94 L8 50 Z',
    stamp: 'M14 14 H86 V86 H14 Z',
    ticket: 'M10 26 H90 V42 A8 8 0 0 0 90 58 V74 H10 V58 A8 8 0 0 0 10 42 Z',
    arch: 'M18 90 V46 A32 32 0 0 1 82 46 V90 Z',
    castle: 'M20 90 V44 L30 34 V20 L38 28 V42 L50 10 L62 42 V28 L70 20 V34 L80 44 V90 Z',
    badge: 'M24 14 H76 L88 30 L82 72 L50 92 L18 72 L12 30 Z',
  };

  const iconSize = size === 'sm' ? 16 : size === 'lg' ? 30 : 22;

  return (
    <div
      className={`relative flex items-center justify-center overflow-visible bg-transparent ${className}`}
      aria-label={pin.title}
    >
      <svg
        viewBox="0 0 100 100"
        className="h-[88%] w-[88%] drop-shadow-[0_12px_18px_rgba(2,7,18,0.72)] transition-transform duration-300 group-hover:scale-[1.06]"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={mLight} />
            <stop offset="45%" stopColor={mMid} />
            <stop offset="78%" stopColor={mLight} />
            <stop offset="100%" stopColor={mDark} />
          </linearGradient>
          <linearGradient id={bgId} x1="15%" y1="0%" x2="85%" y2="100%">
            <stop offset="0%" stopColor={baseEmblem.primaryColor} />
            <stop offset="100%" stopColor={baseEmblem.secondaryColor} />
          </linearGradient>
          <linearGradient id={glossId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
            <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.03" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.2" />
          </linearGradient>
        </defs>

        {/* Outer metallic bevel */}
        <path
          d={shapePath[shape]}
          fill={`url(#${bgId})`}
          stroke={`url(#${gradId})`}
          strokeWidth="5"
          strokeLinejoin="round"
        />
        {/* Enamel sheen overlay */}
        <path
          d={shapePath[shape]}
          fill={`url(#${glossId})`}
          transform="translate(50 50) scale(0.92) translate(-50 -50)"
        />
        {/* Inner filigree border */}
        <path
          d={shapePath[shape]}
          fill="none"
          stroke={baseEmblem.accentColor}
          strokeOpacity="0.34"
          strokeWidth="1"
          transform="translate(50 50) scale(0.83) translate(-50 -50)"
        />
        {/* Specular light sweep */}
        <path d="M22 20 L76 14 L56 44 L14 38 Z" fill="white" fillOpacity="0.08" />

        <text
          x="50"
          y="71"
          textAnchor="middle"
          fill={baseEmblem.accentColor}
          fontSize="15.5"
          fontWeight="800"
          fontFamily="Plus Jakarta Sans, sans-serif"
          letterSpacing="0.07em"
        >
          {baseEmblem.monogram}
        </text>
        {size !== 'sm' && (
          <text
            x="50"
            y="83"
            textAnchor="middle"
            fill={baseEmblem.accentColor}
            fillOpacity="0.78"
            fontSize="5.2"
            fontWeight="600"
            fontFamily="IBM Plex Mono, monospace"
            letterSpacing="0.09em"
          >
            {baseEmblem.sublabel}
          </text>
        )}
      </svg>
      <div
        className="pointer-events-none absolute flex items-center justify-center"
        style={{ top: size === 'sm' ? '25%' : '28%' }}
      >
        <MotifIcon
          size={iconSize}
          style={{ color: baseEmblem.accentColor, filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.45))' }}
          strokeWidth={1.8}
        />
      </div>
    </div>
  );
};
