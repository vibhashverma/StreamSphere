import { authRoutes } from './modules/auth/routes';
import { catalogRoutes } from './modules/catalog/routes';
import { insightRoutes } from './modules/insights/routes';
import { mediaRoutes } from './modules/media/routes';
import { playbackRoutes } from './modules/playback/routes';
import { playlistRoutes } from './modules/playlists/routes';
import { staffRoutes } from './modules/staff/routes';
import { subscriptionRoutes } from './modules/subscriptions/routes';

export const API_PREFIX = '/api/v1';

export const allRoutes = [...authRoutes, ...catalogRoutes, ...mediaRoutes, ...playbackRoutes, ...subscriptionRoutes, ...playlistRoutes, ...insightRoutes, ...staffRoutes];
