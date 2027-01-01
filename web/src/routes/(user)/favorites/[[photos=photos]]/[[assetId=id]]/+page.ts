import { Route } from '#lib/route.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load = (async ({ url, params }) => {
  await authenticate(url);

  if (!params.photos && !params.assetId && !url.searchParams.has('at')) {
    redirect(307, `${Route.hub()}?view=favorites`);
  }

  const $t = await getFormatter();

  return {
    meta: {
      title: $t('favorites'),
    },
  };
}) satisfies PageLoad;
