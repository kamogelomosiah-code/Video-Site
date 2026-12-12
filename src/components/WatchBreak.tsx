import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { AdUnit, PublicVideo } from '../../shared/types';
import { AdSlot, Thumb } from './Media';
import { Button, Modal } from './ui';

const WAIT_SECONDS = 3;

/**
 * The ad window shown when someone taps Watch, just before they leave for the original site.
 * The ad is the one set up for the space “Before the video” (Admin → Ads). Going on needs one more tap,
 * which is also what lets the browser open the video in a new tab.
 */
export default function WatchBreak({ ad, video, site, onContinue, onClose }: {
  ad: AdUnit | null;
  video: PublicVideo;
  site: string;
  onContinue: () => void;
  onClose: () => void;
}) {
  const [left, setLeft] = useState(WAIT_SECONDS);
  useEffect(() => {
    if (!ad) return;
    setLeft(WAIT_SECONDS);
    const t = setInterval(() => setLeft((n) => (n > 0 ? n - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [ad]);

  return (
    <Modal open={!!ad} onClose={onClose} title="Your video is ready">
      <div data-testid="watch-break" className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl bg-zinc-900/70 p-2.5">
          <Thumb src={video.thumbnailUrl} focus={video.thumbFocus} alt="" className="h-14 w-24 shrink-0 rounded-lg" />
          <div className="min-w-0">
            <p className="line-clamp-2 text-sm font-semibold leading-snug">{video.title}</p>
            <p className="text-xs text-zinc-500">on {site}</p>
          </div>
        </div>
        {ad && <AdSlot slot="watch_interstitial" preloaded={ad} />}
        <Button onClick={onContinue} disabled={left > 0} className="h-12 w-full text-base" data-testid="watch-break-continue">
          {left > 0 ? `Continue in ${left}…` : <>Continue to {site} <ExternalLink className="h-4 w-4" /></>}
        </Button>
      </div>
    </Modal>
  );
}
