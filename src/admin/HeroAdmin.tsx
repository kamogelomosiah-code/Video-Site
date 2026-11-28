import { ImageIcon } from 'lucide-react';
import { api } from '../lib/api';
import { usePageTitle, useSettings } from '../lib/settings';
import { useFetch } from '../lib/utils';
import { Badge } from '../components/ui';
import { Thumb } from '../components/Media';
import ResourceAdmin from './ResourceAdmin';

type Slide = {
  id: string; title?: string; text?: string; callout?: string; imageUrl?: string; imageFocus?: any; link?: string;
  buttonLabel?: string; videoId?: string; order?: number; active?: boolean;
};
type VideoRow = { id: string; title: string; thumbnailUrl: string; thumbFocus?: any };

/**
 * Admin → Home hero: the big rotating pictures at the top of the home page.
 * Each slide has its own picture (uploaded or a link, with a crop), words and button.
 * Choosing a video fills in whatever you leave blank (its picture, title and page).
 * With no slides switched on, the home page shows the Trending videos instead.
 */
export default function HeroAdmin() {
  usePageTitle('Admin · Home hero');
  const { settings } = useSettings();
  const { data: vids } = useFetch(() => api.get<{ items: VideoRow[] }>('/admin/videos?limit=100&sort=newest'), []);
  const videos = vids?.items || [];
  const byId = new Map(videos.map((v) => [v.id, v]));
  return (
    <>
      {!settings.heroSlides && (
        <p className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          The big pictures are switched off in Site settings → Home page (“Rotating featured videos”). Switch them on to show these slides.
        </p>
      )}
      <ResourceAdmin<Slide>
        title="Home hero"
        description="The big rotating pictures at the top of the home page. Add your own slides with any picture, words and link, and put them in order. With no slides switched on, the home page shows your Trending videos."
        endpoint="hero"
        noun="slide"
        defaults={{ title: '', text: '', callout: '', imageUrl: '', link: '', buttonLabel: '', videoId: '', order: 10, active: true }}
        sort={(a, b) => (a.order ?? 0) - (b.order ?? 0)}
        searchText={(s) => `${s.title || ''} ${s.text || ''} ${byId.get(s.videoId || '')?.title || ''}`}
        fields={(draft) => [
          {
            key: 'videoId', label: 'Video (optional)', type: 'select',
            hint: 'Links the slide to a video. Anything you leave blank below (picture, title, link) comes from it.',
            options: [{ value: '', label: '— No video —' }, ...videos.map((v) => ({ value: v.id, label: v.title }))],
          },
          { key: 'imageUrl', label: 'Picture', type: 'image', hint: draft.videoId && !draft.imageUrl ? 'Leave empty to use the video’s picture. Wide pictures work best (1920 × 820 or larger).' : 'Wide pictures work best (1920 × 820 or larger). Upload one or paste a link.' },
          { key: 'imageFocus', label: 'Which part shows', type: 'focus', source: 'imageUrl', ratio: 16 / 9, hint: 'Drag to choose the part that matters. Phones show a taller crop and wide screens a wider one, centred on this point.' },
          { key: 'title', label: 'Title', type: 'text', placeholder: draft.videoId ? byId.get(draft.videoId)?.title || '' : 'e.g. New this week', hint: draft.videoId ? 'Leave empty to use the video’s title.' : undefined },
          { key: 'text', label: 'Short text (optional)', type: 'text', placeholder: 'One line under the title' },
          { key: 'callout', label: 'Label (optional)', type: 'text', half: true, placeholder: settings.heroCallout || 'Trending now', hint: 'The small badge. Empty = the one in Site settings.' },
          { key: 'buttonLabel', label: 'Button text', type: 'text', half: true, placeholder: 'Watch now' },
          { key: 'link', label: 'Button link (optional)', type: 'text', placeholder: draft.videoId ? 'The video’s page' : '/c/comedy or https://…', hint: 'A page on this site (starting with /) or a website (https://…). Empty with a video = the video’s page; empty without = no button.' },
          { key: 'order', label: 'Position', type: 'number', half: true, hint: '1 shows first.' },
          { key: 'active', label: 'Show this slide', type: 'toggle', defaultOn: true },
        ]}
        columns={[
          {
            label: 'Slide',
            render: (s) => {
              const v = byId.get(s.videoId || '');
              const img = s.imageUrl || v?.thumbnailUrl;
              return (
                <span className="flex items-center gap-3">
                  {/* the crop zooms inside its frame */}
                  <span className="h-10 w-20 shrink-0 overflow-hidden rounded-md bg-zinc-900">
                    {img ? <Thumb src={img} focus={s.imageUrl ? s.imageFocus : s.imageFocus || v?.thumbFocus} alt="" className="h-full w-full" /> : <span className="flex h-full w-full items-center justify-center"><ImageIcon className="h-4 w-4 text-zinc-600" /></span>}
                  </span>
                  <span className="min-w-0">
                    <span className="line-clamp-1 font-medium">{s.title || v?.title || '(no title)'}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-xs text-zinc-500">
                      <span>#{s.order ?? 0}</span>
                      <Badge on={s.active !== false} yes="Shown" no="Hidden" />
                      {s.text && <span className="line-clamp-1 hidden sm:inline">{s.text}</span>}
                    </span>
                  </span>
                </span>
              );
            },
          },
        ]}
      />
    </>
  );
}
