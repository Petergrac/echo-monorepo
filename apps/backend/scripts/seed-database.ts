/**
 * Seeds Echo with a realistic demo dataset: personas, follows, posts illustrated
 * with real Unsplash photography, engagement, notifications, and chat threads.
 *
 * Usage (from apps/backend):
 *   pnpm seed                       # only runs on an empty database
 *   SEED_RESET=true pnpm seed       # TRUNCATE every table, then seed
 *   SEED_FETCH_ONLY=true pnpm seed  # warm the Unsplash cache without touching the DB
 *   SEED_REFRESH_UNSPLASH=true ...  # ignore the cache and re-query Unsplash
 *   SEED_NO_SYNC=true ...           # skip TypeORM's schema diff (tables already exist)
 *
 * Safety: a database that already has users is never wiped implicitly. The script
 * refuses to run unless SEED_RESET=true is passed explicitly.
 *
 * Media: photos are hotlinked from Unsplash's CDN — their API guidelines require
 * hotlinking plus attribution — so nothing is uploaded to Cloudinary. Every post
 * carries the photographer credit in its caption, and the full manifest is written
 * to scripts/.cache/unsplash/attribution.json. Images only: Unsplash has no video
 * API and Pexels is deliberately not used.
 */
import { DataSource, Repository } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategy';
import { faker } from '@faker-js/faker';
import * as argon2 from 'argon2';
import { config } from 'dotenv';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConversationType,
  MediaResourceType,
  MessageStatus,
  MessageType,
  NotificationType,
  PostVisibility,
  UserRole,
} from '@echo/shared';

//* The seed is run directly by ts-node, so load apps/backend/.env by path rather
//* than depending on the shell's cwd.
config({ path: join(__dirname, '..', '.env'), quiet: true });
config({ quiet: true });

import { User } from '../src/modules/auth/entities/user.entity';
import { AuditLog } from '../src/modules/auth/entities/audit-log.entity';
import { RefreshToken } from '../src/modules/auth/entities/refresh-token.entity';
import { EmailToken } from '../src/modules/auth/entities/email-token.entity';
import { Post } from '../src/modules/posts/entities/post.entity';
import { Media } from '../src/modules/posts/entities/media.entity';
import { Like } from '../src/modules/posts/entities/post-like.entity';
import { Bookmark } from '../src/modules/posts/entities/bookmark.entity';
import { Reply } from '../src/modules/posts/entities/reply.entity';
import { Repost } from '../src/modules/posts/entities/repost.entity';
import { Mention } from '../src/modules/posts/entities/mention.entity';
import {
  Hashtag,
  PostHashtag,
} from '../src/modules/posts/entities/hashtag.entity';
import { Follow } from '../src/modules/users/follow/entities/follow.entity';
import { Notification } from '../src/modules/notifications/entities/notification.entity';
import { NotificationPreferences } from '../src/modules/notifications/entities/notification-preferences.entity';
import { Conversation } from '../src/modules/chat/entities/conversation.entity';
import { ConversationParticipant } from '../src/modules/chat/entities/conversation-participant.entity';
import { Message } from '../src/modules/chat/entities/message.entity';
import { MessageReaction } from '../src/modules/chat/entities/message-reaction.entity';
import { MessageReadReceipt } from '../src/modules/chat/entities/message-read-receipt.entity';
import { buildNotificationDedupeKey } from '../src/common/utils/notification-dedupe-key';

//TODO ==================== UNSPLASH ====================

interface UnsplashPhoto {
  id: string;
  width: number;
  height: number;
  urls: { raw: string; regular: string; small: string };
  user: { name: string; username: string; links: { html: string } };
  links: { html: string; download_location: string };
}

interface UnsplashCacheEntry {
  query: string;
  fetchedAt: string;
  photos: UnsplashPhoto[];
}

interface TopicSeed {
  slug: string;
  query: string;
  tags: string[];
  captions: string[];
}

type VoiceKey = 'tech' | 'design' | 'photo' | 'life';

interface PersonaSeed {
  username: string;
  firstName: string;
  lastName: string;
  bio: string;
  location: string;
  website?: string;
  role?: UserRole;
  isModerator?: boolean;
  interests: string[];
  voice: VoiceKey;
}

interface ChatScript {
  type: ConversationType;
  name?: string;
  participants: string[];
  admin: string;
  messages: { from: string; text: string; gapMinutes: number }[];
}

interface NewNotification {
  type: NotificationType;
  recipientId: string;
  actorId: string;
  postId?: string;
  replyId?: string;
  conversationId?: string;
  messageId?: string;
  createdAt: Date;
  metadata?: { content?: string };
}

//TODO ==================== CONTENT ====================

/**
 * Each topic maps to one Unsplash search. Captions are hand-written per topic so
 * an alpine photo never gets a caption about coffee.
 */
const TOPICS: TopicSeed[] = [
  {
    slug: 'mountains',
    query: 'mountain lake landscape',
    tags: ['travel', 'nature'],
    captions: [
      'Got up at 4:40 to catch this. Worth every minute of lost sleep.',
      'Ten kilometres of switchbacks for one view. Would do it again tomorrow.',
      'The kind of quiet that makes you forget your phone exists.',
      'Alpine air, cold hands, warm coffee. Perfect morning.',
    ],
  },
  {
    slug: 'city-night',
    query: 'city skyline night lights',
    tags: ['city', 'photography'],
    captions: [
      'Cities look honest at night. Everything is either lit or asleep.',
      'Walked home the long way because the light was doing that thing again.',
      'Somewhere between the last train and the first coffee.',
    ],
  },
  {
    slug: 'workspace',
    query: 'minimal desk setup laptop coffee',
    tags: ['workspace', 'productivity'],
    captions: [
      'New desk setup. Fewer cables, fewer decisions before 10am.',
      'The best productivity tool is a door that closes.',
      'Reset the desk, reset the week.',
      'Slow morning, small commit, clear head.',
    ],
  },
  {
    slug: 'forest',
    query: 'forest trail sunlight',
    tags: ['nature', 'hiking'],
    captions: [
      'A walk in the woods beats a meeting that could have been an email.',
      'The trail was muddy, the company was good, the signal was gone.',
      'Forest bathing is a real thing and I am now insufferable about it.',
    ],
  },
  {
    slug: 'architecture',
    query: 'minimal architecture concrete lines',
    tags: ['architecture', 'design'],
    captions: [
      'Good architecture does not ask for attention. It just works.',
      'Spent a lunch break looking up. Recommended.',
      'Concrete, light, and one very lucky shadow.',
    ],
  },
  {
    slug: 'ocean',
    query: 'ocean waves beach coast',
    tags: ['ocean', 'travel'],
    captions: [
      'Salt in the air, sand in the laptop bag. Worth it.',
      'The ocean does not care about your roadmap.',
      'Five minutes by the water resets more than an hour of scrolling.',
    ],
  },
  {
    slug: 'coffee',
    query: 'coffee cup cafe morning',
    tags: ['coffee', 'daily'],
    captions: [
      'Third cup. The code is not getting better but the mood is.',
      'Found a cafe with actual natural light and no playlist. Instant regular.',
      'Coffee first, architecture decisions second.',
    ],
  },
  {
    slug: 'city-street',
    query: 'street photography city people',
    tags: ['photography', 'city'],
    captions: [
      'Waited twelve minutes for this frame. Nobody noticed me, which is the goal.',
      'Street photography is just paying attention in public.',
      'Every corner has a story if you stand still long enough.',
    ],
  },
  {
    slug: 'snow',
    query: 'snowy mountain winter cabin',
    tags: ['winter', 'travel'],
    captions: [
      'Cold enough that the camera battery gave up before I did.',
      'Snow makes every street look like it was designed by the same person.',
      'Skiing is just falling with better lighting.',
    ],
  },
  {
    slug: 'desert',
    query: 'desert road landscape',
    tags: ['travel', 'roadtrip'],
    captions: [
      'No signal for six hours. Best day of the trip.',
      'The road was straight, the playlist was long, the fuel gauge was optimistic.',
      'Nothing humbles you faster than a desert at noon.',
    ],
  },
  {
    slug: 'books',
    query: 'books reading coffee table',
    tags: ['books', 'learning'],
    captions: [
      'Re-reading old notes is the cheapest mentorship there is.',
      'Finished a book without opening a single tab. Feels like a superpower.',
      'The stack on my desk is now a load-bearing structure.',
    ],
  },
  {
    slug: 'concert',
    query: 'concert stage lights crowd',
    tags: ['music', 'live'],
    captions: [
      'Live music reminds you that latency matters outside software too.',
      'Front row, bad phone camera, excellent night.',
      'The bass was so loud my watch asked if I was okay.',
    ],
  },
  {
    slug: 'studio',
    query: 'designer studio desk creative',
    tags: ['design', 'studio'],
    captions: [
      'Half of design is deciding what to leave out.',
      'Sketching first saved me three hours of moving rectangles around.',
      'New markers, same 40 unfinished ideas.',
    ],
  },
  {
    slug: 'sky',
    query: 'clouds sunset sky pastel',
    tags: ['sky', 'daily'],
    captions: [
      'Stepped outside for air and got an entire colour palette for free.',
      'No filter, no edit, just the right eleven minutes.',
      'The sky is the only feed I still check every day.',
    ],
  },
  {
    slug: 'train',
    query: 'train window travel landscape',
    tags: ['travel', 'train'],
    captions: [
      'Window seat on a slow train is the most underrated productivity mode.',
      'Wrote more on this four-hour ride than in the last four days at a desk.',
      'The best view is the one you did not pay extra for.',
    ],
  },
  {
    slug: 'craft',
    query: 'pottery handmade craft workshop',
    tags: ['craft', 'making'],
    captions: [
      'Made a bowl that leans slightly left. Keeping it.',
      'Hands-on work fixes a brain that has been in abstractions all week.',
      'The wheel does not care about your sprint velocity.',
    ],
  },
  {
    slug: 'running',
    query: 'running trail fitness outdoors',
    tags: ['running', 'fitness'],
    captions: [
      'Easy run today. The trick is keeping it easy.',
      'Running is my only meeting where I cannot be interrupted.',
      'Slow ten kilometres, good podcast, zero regrets.',
    ],
  },
  {
    slug: 'plants',
    query: 'houseplants interior natural light',
    tags: ['home', 'plants'],
    captions: [
      'The plants survived another release cycle. So did I.',
      'Added one more plant. This is a warning, not a flex.',
      'Morning light on the windowsill is the cheapest renovation.',
    ],
  },
];

/** Text-only posts, written in each persona's voice. */
const TEXT_POSTS: Record<VoiceKey, string[]> = {
  tech: [
    'Unpopular opinion: most caching problems are just N+1 queries wearing a hat.',
    'Spent two hours on a bug that turned out to be a timezone. It is always the timezone.',
    'A good error message saves more debugging time than a good framework.',
    'Reminder that the database is also a distributed system and it also lies to you.',
    'Shipped a small change today. Small changes are wildly underrated.',
    'Reading somebody else’s code is the fastest way to raise your own standards.',
    'The best code review comment I ever got was “why does this exist?”',
    'Naming things is hard because naming things is design.',
    'The feature is done. Now we figure out how to let people find it.',
    'Wrote the migration, wrote the rollback, slept well.',
  ],
  design: [
    'If the design needs an onboarding tour to explain itself, it is not finished.',
    'Whitespace is not empty space. It is the part that does the work.',
    'Every design system eventually becomes an internal debate about buttons.',
    'Prototypes are for answering questions, not for showing off.',
    'Good defaults are a form of empathy.',
    'The best interface is the one you forget you used.',
    'Spent the afternoon removing things. Best design session of the month.',
  ],
  photo: [
    'Best camera is the one you actually carry.',
    'Golden hour is a deadline you can see.',
    'Learn your light first, your gear second.',
    'A photo you did not take is also a photo you did not take.',
    'Printed three of my own shots and immediately liked them more.',
    'The frame is a promise that you saw something clearly.',
  ],
  life: [
    'Six months in and the plants are still alive. Confidence: rising.',
    'Took a day off the internet. The internet did not notice. Highly recommended.',
    'Small ritual that fixes my week: walk before opening the laptop.',
    'The trick to making time is deciding what you are not going to do.',
    'Moved the desk to the window. Productivity unchanged, mood improved.',
  ],
};

const REPLY_LINES = [
  'This is excellent.',
  'Saving this for later.',
  'Had the exact same thought last week.',
  'Okay this made me laugh.',
  'Wait, tell me more about this.',
  'Completely agree.',
  'Needed this reminder today.',
  'The composition here is unreal.',
  'Where was this taken?',
  'That second photo though.',
  'I have been trying to explain this to my team for months.',
  'This is the kind of update I want from social media.',
  'Honestly the best thing I have seen all week.',
  'Adding this to my weekend list.',
];

//TODO ==================== PERSONAS ====================

const PERSONAS: PersonaSeed[] = [
  {
    username: 'maya_chen',
    firstName: 'Maya',
    lastName: 'Chen',
    bio: 'Product designer. Type nerd. Reducing screens until they feel calm.',
    location: 'San Francisco, USA',
    website: 'https://mayachen.design',
    interests: ['studio', 'architecture', 'workspace', 'coffee'],
    voice: 'design',
  },
  {
    username: 'devon_brooks',
    firstName: 'Devon',
    lastName: 'Brooks',
    bio: 'Backend engineer. Postgres apologist. I measure twice and cache once.',
    location: 'Austin, USA',
    interests: ['workspace', 'city-night', 'coffee', 'books'],
    voice: 'tech',
  },
  {
    username: 'aisha_r',
    firstName: 'Aisha',
    lastName: 'Rahman',
    bio: 'Machine learning engineer. Interested in small models and big questions.',
    location: 'Toronto, Canada',
    interests: ['books', 'workspace', 'sky', 'mountains'],
    voice: 'tech',
  },
  {
    username: 'lucas_m',
    firstName: 'Lucas',
    lastName: 'Moreau',
    bio: 'Photographer. Mountains, cities, and the people in between.',
    location: 'Lyon, France',
    website: 'https://lucasmoreau.photo',
    interests: ['mountains', 'city-street', 'snow', 'ocean'],
    voice: 'photo',
  },
  {
    username: 'priya_nair',
    firstName: 'Priya',
    lastName: 'Nair',
    bio: 'Frontend engineer. Accessibility is not a checklist, it is the job.',
    location: 'London, UK',
    interests: ['studio', 'workspace', 'city-night', 'train'],
    voice: 'tech',
  },
  {
    username: 'tobias_h',
    firstName: 'Tobias',
    lastName: 'Hartmann',
    bio: 'SRE. I make dashboards and then worry about them.',
    location: 'Berlin, Germany',
    interests: ['city-night', 'workspace', 'train', 'running'],
    voice: 'tech',
  },
  {
    username: 'sofia_reyes',
    firstName: 'Sofia',
    lastName: 'Reyes',
    bio: 'Illustrator and designer. Drawn to warm colours and simple shapes.',
    location: 'Mexico City, Mexico',
    website: 'https://sofiareyes.art',
    interests: ['studio', 'architecture', 'craft', 'plants'],
    voice: 'design',
  },
  {
    username: 'kenji_w',
    firstName: 'Kenji',
    lastName: 'Watanabe',
    bio: 'iOS developer. Swift by day, film camera by weekend.',
    location: 'Tokyo, Japan',
    interests: ['city-street', 'train', 'coffee', 'city-night'],
    voice: 'tech',
  },
  {
    username: 'amara_o',
    firstName: 'Amara',
    lastName: 'Okafor',
    bio: 'Writer and editor. Stories about technology that do not sound like press releases.',
    location: 'Lagos, Nigeria',
    interests: ['books', 'city-street', 'ocean', 'coffee'],
    voice: 'life',
  },
  {
    username: 'nikhil_p',
    firstName: 'Nikhil',
    lastName: 'Patel',
    bio: 'Founder. Currently building tools for small teams. Ask me about pricing pages.',
    location: 'Bengaluru, India',
    interests: ['workspace', 'city-night', 'train', 'coffee'],
    voice: 'tech',
  },
  {
    username: 'elena_f',
    firstName: 'Elena',
    lastName: 'Fischer',
    bio: 'Data scientist. Climate, energy, and honest uncertainty intervals.',
    location: 'Vienna, Austria',
    interests: ['mountains', 'books', 'plants', 'sky'],
    voice: 'tech',
  },
  {
    username: 'marcus_j',
    firstName: 'Marcus',
    lastName: 'Johnson',
    bio: 'Security researcher. Assume the database is already compromised.',
    location: 'Seattle, USA',
    interests: ['city-night', 'workspace', 'running', 'train'],
    voice: 'tech',
  },
  {
    username: 'yuna_park',
    firstName: 'Yuna',
    lastName: 'Park',
    bio: 'Motion designer. Easing curves are the closest thing to magic.',
    location: 'Seoul, South Korea',
    interests: ['studio', 'city-street', 'concert', 'sky'],
    voice: 'design',
  },
  {
    username: 'omar_h',
    firstName: 'Omar',
    lastName: 'Haddad',
    bio: 'Full-stack developer. I like small services and big breakfasts.',
    location: 'Amman, Jordan',
    interests: ['workspace', 'desert', 'coffee', 'books'],
    voice: 'tech',
  },
  {
    username: 'lena_novak',
    firstName: 'Lena',
    lastName: 'Novak',
    bio: 'Coffee roaster and photographer. Two hobbies that justify the other.',
    location: 'Prague, Czechia',
    website: 'https://lenanovak.coffee',
    interests: ['coffee', 'city-street', 'mountains', 'craft'],
    voice: 'photo',
  },
  {
    username: 'rafael_s',
    firstName: 'Rafael',
    lastName: 'Santos',
    bio: 'Android developer. Offline-first is not a feature, it is a strategy.',
    location: 'São Paulo, Brazil',
    interests: ['city-night', 'running', 'ocean', 'coffee'],
    voice: 'tech',
  },
  {
    username: 'hanna_l',
    firstName: 'Hanna',
    lastName: 'Lindqvist',
    bio: 'Environmental scientist. Data, glaciers, and long walks.',
    location: 'Stockholm, Sweden',
    interests: ['snow', 'mountains', 'ocean', 'running'],
    voice: 'life',
  },
  {
    username: 'theo_adams',
    firstName: 'Theo',
    lastName: 'Adams',
    bio: 'Music producer. Between two releases and too many plugins.',
    location: 'Brooklyn, USA',
    interests: ['concert', 'city-street', 'sky', 'craft'],
    voice: 'life',
  },
  {
    username: 'demo',
    firstName: 'Demo',
    lastName: 'User',
    bio: 'This is the demo account. Everything here is fictional and seeded on purpose.',
    location: 'Echo',
    interests: ['coffee', 'city-night', 'mountains', 'workspace'],
    voice: 'life',
  },
  {
    username: 'admin',
    firstName: 'Echo',
    lastName: 'Admin',
    bio: 'Platform steward. Mostly here to keep the lights on.',
    location: 'Echo',
    role: UserRole.ADMIN,
    isModerator: true,
    interests: ['workspace', 'books', 'architecture', 'city-night'],
    voice: 'tech',
  },
];

//TODO ==================== CHATS ====================

const CHATS: ChatScript[] = [
  {
    type: ConversationType.DIRECT,
    participants: ['maya_chen', 'priya_nair'],
    admin: 'maya_chen',
    messages: [
      {
        from: 'maya_chen',
        text: 'Hey Priya, do you have five minutes to look at the settings screen?',
        gapMinutes: 0,
      },
      { from: 'priya_nair', text: 'Sure, send it over.', gapMinutes: 4 },
      {
        from: 'maya_chen',
        text: 'It is the empty state for notification preferences. Feels heavy.',
        gapMinutes: 1,
      },
      {
        from: 'priya_nair',
        text: 'The copy is doing too much. One line and a switch is enough.',
        gapMinutes: 6,
      },
      {
        from: 'maya_chen',
        text: 'That is what I suspected. I will trim it tonight.',
        gapMinutes: 2,
      },
      {
        from: 'priya_nair',
        text: 'Also the toggle hit area is small on mobile.',
        gapMinutes: 3,
      },
      {
        from: 'maya_chen',
        text: 'Good catch. Bumping it to 44px.',
        gapMinutes: 5,
      },
      {
        from: 'priya_nair',
        text: 'Perfect. Send me the update tomorrow.',
        gapMinutes: 2,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['devon_brooks', 'tobias_h'],
    admin: 'devon_brooks',
    messages: [
      {
        from: 'devon_brooks',
        text: 'Deploy is green. Rollout is at 25 percent.',
        gapMinutes: 0,
      },
      { from: 'tobias_h', text: 'Any change in p99?', gapMinutes: 3 },
      {
        from: 'devon_brooks',
        text: 'Flat. Actually slightly better on the feed endpoint.',
        gapMinutes: 2,
      },
      { from: 'tobias_h', text: 'Nice. What fixed it?', gapMinutes: 5 },
      {
        from: 'devon_brooks',
        text: 'We stopped re-fetching the same author for every post in the feed.',
        gapMinutes: 4,
      },
      {
        from: 'tobias_h',
        text: 'The classic N plus one strikes again.',
        gapMinutes: 1,
      },
      {
        from: 'devon_brooks',
        text: 'Every single time. Keeping it at 25 percent for an hour.',
        gapMinutes: 2,
      },
      {
        from: 'tobias_h',
        text: 'I will watch the error rate from my side.',
        gapMinutes: 6,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['lucas_m', 'lena_novak'],
    admin: 'lucas_m',
    messages: [
      {
        from: 'lucas_m',
        text: 'Golden hour is at 18:42 tomorrow. Still up for the harbour walk?',
        gapMinutes: 0,
      },
      {
        from: 'lena_novak',
        text: 'Yes. Bringing the 35mm and the good thermos.',
        gapMinutes: 9,
      },
      {
        from: 'lucas_m',
        text: 'Good. The forecast says partly cloudy, which is perfect.',
        gapMinutes: 3,
      },
      {
        from: 'lena_novak',
        text: 'Meet at the old pier or the coffee place first?',
        gapMinutes: 2,
      },
      { from: 'lucas_m', text: 'Coffee first, obviously.', gapMinutes: 1 },
      {
        from: 'lena_novak',
        text: 'Correct answer. See you at 17:30.',
        gapMinutes: 4,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['kenji_w', 'rafael_s'],
    admin: 'kenji_w',
    messages: [
      {
        from: 'kenji_w',
        text: 'Did the new build fix the keyboard jump on Android?',
        gapMinutes: 0,
      },
      {
        from: 'rafael_s',
        text: 'It does. The nav bar inset was the culprit.',
        gapMinutes: 7,
      },
      {
        from: 'kenji_w',
        text: 'Of course it was. Can you send me the patch?',
        gapMinutes: 2,
      },
      {
        from: 'rafael_s',
        text: 'Already pushed. Commit is called fix keyboard inset, very original.',
        gapMinutes: 3,
      },
      { from: 'kenji_w', text: 'Poetry. Testing now.', gapMinutes: 1 },
      {
        from: 'rafael_s',
        text: 'Let me know if the safe area still misbehaves on the older devices.',
        gapMinutes: 5,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['sofia_reyes', 'yuna_park'],
    admin: 'sofia_reyes',
    messages: [
      {
        from: 'sofia_reyes',
        text: 'Saw the motion test. The easing on the cards is gorgeous.',
        gapMinutes: 0,
      },
      {
        from: 'yuna_park',
        text: 'Thank you! I switched to a spring and it changed everything.',
        gapMinutes: 6,
      },
      {
        from: 'sofia_reyes',
        text: 'It feels physical now instead of mechanical.',
        gapMinutes: 2,
      },
      {
        from: 'yuna_park',
        text: 'That was exactly the goal. Do you want to use it on the onboarding too?',
        gapMinutes: 4,
      },
      {
        from: 'sofia_reyes',
        text: 'Yes, but lighter. Maybe half the travel distance.',
        gapMinutes: 3,
      },
      {
        from: 'yuna_park',
        text: 'I will make a version and send a clip.',
        gapMinutes: 2,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['amara_o', 'theo_adams'],
    admin: 'amara_o',
    messages: [
      {
        from: 'amara_o',
        text: 'The zine layout is ready. Do you still want the track on page four?',
        gapMinutes: 0,
      },
      {
        from: 'theo_adams',
        text: 'Yes, but keep it short. Like a six-second loop.',
        gapMinutes: 8,
      },
      {
        from: 'amara_o',
        text: 'Six seconds it is. I will put a small QR code in the corner.',
        gapMinutes: 3,
      },
      {
        from: 'theo_adams',
        text: 'That is a nice touch. Can it link to the long version?',
        gapMinutes: 2,
      },
      {
        from: 'amara_o',
        text: 'That is the idea. I will send the proof tonight.',
        gapMinutes: 5,
      },
      {
        from: 'theo_adams',
        text: 'Perfect. Really happy with how this turned out.',
        gapMinutes: 1,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['elena_f', 'hanna_l'],
    admin: 'elena_f',
    messages: [
      {
        from: 'elena_f',
        text: 'The new climate dataset is up. 40 years of daily readings.',
        gapMinutes: 0,
      },
      {
        from: 'hanna_l',
        text: 'That is fantastic. Is the station metadata included?',
        gapMinutes: 6,
      },
      {
        from: 'elena_f',
        text: 'Yes, plus a confidence score per record.',
        gapMinutes: 2,
      },
      {
        from: 'hanna_l',
        text: 'That confidence column is going to save me weeks of cleaning.',
        gapMinutes: 4,
      },
      {
        from: 'elena_f',
        text: 'I can send you a notebook with the preprocessing I already did.',
        gapMinutes: 3,
      },
      {
        from: 'hanna_l',
        text: 'Please do. I owe you a very large coffee.',
        gapMinutes: 1,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['omar_h', 'demo'],
    admin: 'omar_h',
    messages: [
      {
        from: 'omar_h',
        text: 'Hey, welcome to Echo! Try the Explore tab if the feed is quiet.',
        gapMinutes: 0,
      },
      {
        from: 'demo',
        text: 'Thanks! Still figuring out how everything works.',
        gapMinutes: 3,
      },
      {
        from: 'omar_h',
        text: 'Start by following a few people. The feed fills up fast.',
        gapMinutes: 2,
      },
      {
        from: 'demo',
        text: 'Good tip. The post composer is very smooth by the way.',
        gapMinutes: 4,
      },
      {
        from: 'omar_h',
        text: 'The team will be happy to hear that. You can also message anyone directly.',
        gapMinutes: 2,
      },
      {
        from: 'demo',
        text: 'Good to know. I will poke around a bit more.',
        gapMinutes: 3,
      },
      {
        from: 'omar_h',
        text: 'Enjoy. I am around if anything looks broken.',
        gapMinutes: 1,
      },
    ],
  },
  {
    type: ConversationType.DIRECT,
    participants: ['admin', 'demo'],
    admin: 'admin',
    messages: [
      {
        from: 'admin',
        text: 'Welcome to Echo. This is the demo account for the portfolio build.',
        gapMinutes: 0,
      },
      { from: 'demo', text: 'Hi! Nice to be here.', gapMinutes: 2 },
      {
        from: 'admin',
        text: 'Every account in this workspace is fictional and seeded for demonstration.',
        gapMinutes: 1,
      },
      {
        from: 'admin',
        text: 'Feel free to post, like, bookmark, and message. It is a safe sandbox.',
        gapMinutes: 3,
      },
      {
        from: 'demo',
        text: 'Understood. I will put it through its paces.',
        gapMinutes: 1,
      },
      {
        from: 'admin',
        text: 'If you find a bug, the admin dashboard under /admin is another good place to look.',
        gapMinutes: 2,
      },
    ],
  },
  {
    type: ConversationType.GROUP,
    name: 'Design crew',
    participants: [
      'maya_chen',
      'sofia_reyes',
      'yuna_park',
      'priya_nair',
      'demo',
    ],
    admin: 'maya_chen',
    messages: [
      {
        from: 'maya_chen',
        text: 'Design sync moved to Thursday this week. Same time.',
        gapMinutes: 0,
      },
      { from: 'priya_nair', text: 'Works for me.', gapMinutes: 4 },
      {
        from: 'sofia_reyes',
        text: 'I might be ten minutes late, school pickup.',
        gapMinutes: 2,
      },
      {
        from: 'maya_chen',
        text: 'No problem, we will start with the review.',
        gapMinutes: 1,
      },
      {
        from: 'yuna_park',
        text: 'I will bring the new motion clips.',
        gapMinutes: 3,
      },
      { from: 'demo', text: 'Looking forward to seeing those.', gapMinutes: 5 },
      {
        from: 'sofia_reyes',
        text: 'Same. Last batch was really strong.',
        gapMinutes: 2,
      },
      {
        from: 'maya_chen',
        text: 'Agenda is in the shared doc, add anything you want covered.',
        gapMinutes: 4,
      },
    ],
  },
  {
    type: ConversationType.GROUP,
    name: 'Infra on-call',
    participants: ['devon_brooks', 'tobias_h', 'marcus_j', 'omar_h'],
    admin: 'devon_brooks',
    messages: [
      {
        from: 'devon_brooks',
        text: 'Reminder: rotating the database password tomorrow at 10:00.',
        gapMinutes: 0,
      },
      {
        from: 'tobias_h',
        text: 'I will update the deploy secrets afterwards.',
        gapMinutes: 7,
      },
      { from: 'marcus_j', text: 'Any downtime expected?', gapMinutes: 3 },
      {
        from: 'devon_brooks',
        text: 'No, the pool will drain old connections naturally.',
        gapMinutes: 2,
      },
      {
        from: 'omar_h',
        text: 'Let me know when the new secret is live and I will redeploy the workers.',
        gapMinutes: 4,
      },
      {
        from: 'tobias_h',
        text: 'Will do. Should be a five minute job.',
        gapMinutes: 2,
      },
      {
        from: 'marcus_j',
        text: 'I will keep an eye on the auth error rate.',
        gapMinutes: 5,
      },
    ],
  },
  {
    type: ConversationType.GROUP,
    name: 'Weekend hikes',
    participants: ['lucas_m', 'lena_novak', 'hanna_l', 'amara_o', 'theo_adams'],
    admin: 'lucas_m',
    messages: [
      {
        from: 'lucas_m',
        text: 'Saturday forecast looks good. Ridge trail, 14 kilometres, moderate.',
        gapMinutes: 0,
      },
      {
        from: 'hanna_l',
        text: 'I am in. What time are we meeting?',
        gapMinutes: 6,
      },
      {
        from: 'lucas_m',
        text: 'Trailhead at eight. Earlier is cooler and quieter.',
        gapMinutes: 2,
      },
      {
        from: 'amara_o',
        text: 'I can drive four people. Coffee stop afterwards?',
        gapMinutes: 3,
      },
      {
        from: 'lena_novak',
        text: 'Obviously. The place near the station does good pastries.',
        gapMinutes: 2,
      },
      {
        from: 'theo_adams',
        text: 'I will bring the speaker for the summit photo montage.',
        gapMinutes: 4,
      },
      {
        from: 'hanna_l',
        text: 'Please tell me that is a joke.',
        gapMinutes: 1,
      },
      { from: 'theo_adams', text: 'It is a joke. Mostly.', gapMinutes: 2 },
    ],
  },
];

//TODO ==================== SEEDER ====================

class DatabaseSeeder {
  private readonly dataSource: DataSource;
  private readonly demoPassword =
    process.env.SEED_PASSWORD?.trim().replace(/^["']|["']$/g, '') ||
    'EchoDemo123!';

  private readonly POSTS_PER_USER = 5;
  private readonly MAX_FOLLOWS_PER_USER = 14;

  private readonly cacheDir = join(__dirname, '.cache', 'unsplash');
  private readonly attribution = new Map<string, UnsplashPhoto>();
  private readonly photosByTopic = new Map<string, UnsplashPhoto[]>();
  private readonly photoCursor = new Map<string, number>();
  private portraits: UnsplashPhoto[] = [];
  private portraitCursor = 0;
  private unsplashRequests = 0;

  //* Notifications are queued across every phase and saved once, deduped on the
  //* same key the app uses, so the seed can never violate the unique constraint.
  private readonly notifications: Notification[] = [];
  private readonly notificationKeys = new Set<string>();

  constructor() {
    const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is not set. Add it to apps/backend/.env.');
    }

    //* Prisma Postgres (and most managed providers) require TLS. `sslmode=require`
    //* is libpq's "encrypt, don't verify the CA" mode, so mirror that here.
    const needsSsl = /sslmode=(require|verify)/i.test(databaseUrl);

    this.dataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
      connectTimeoutMS: 20_000,
      entities: [
        User,
        AuditLog,
        RefreshToken,
        EmailToken,
        Post,
        Media,
        Like,
        Bookmark,
        Reply,
        Repost,
        Mention,
        Hashtag,
        PostHashtag,
        Follow,
        Notification,
        NotificationPreferences,
        Conversation,
        ConversationParticipant,
        Message,
        MessageReaction,
        MessageReadReceipt,
      ],
      synchronize: process.env.SEED_NO_SYNC !== 'true',
      logging: false,
      namingStrategy: new SnakeNamingStrategy(),
    });
  }

  //TODO ==================== CONNECTION ====================

  async initialize() {
    try {
      await this.dataSource.initialize();
      console.log('Database connected');
    } catch (error) {
      console.error(
        'Database connection failed:',
        error instanceof Error ? error.message : error,
      );
      console.error(
        '\nChecklist for a Prisma Postgres database:\n' +
          '  - use the direct host (db.prisma.io), not the pooled one (PgBouncer\n' +
          '    is incompatible with TypeORM synchronize and prepared statements)\n' +
          '  - make sure outbound TCP 5432 is open on this network\n' +
          '  - keep sslmode=require in the connection string',
      );
      process.exit(1);
    }
  }

  async destroy() {
    if (this.dataSource.isInitialized) {
      await this.dataSource.destroy();
    }
  }

  //TODO ==================== SAFETY ====================

  private async countExistingRows(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const entity of this.dataSource.entityMetadatas) {
      counts[entity.tableName] = await this.dataSource
        .getRepository(entity.name)
        .count()
        .catch(() => 0);
    }
    return counts;
  }

  private async assertSafeToRun() {
    const counts = await this.countExistingRows();
    const userCount = counts.users ?? 0;
    const postCount = counts.posts ?? 0;

    if (userCount === 0 && postCount === 0) {
      const alreadyPopulated = Object.entries(counts).filter(
        ([, count]) => count > 0,
      );
      if (alreadyPopulated.length > 0) {
        console.log(
          'Note: unrelated rows already exist (' +
            alreadyPopulated
              .map(([table, count]) => `${table}=${count}`)
              .join(', ') +
            '); leaving them untouched.',
        );
      }
      return;
    }

    if (process.env.SEED_RESET !== 'true') {
      const nonEmpty = Object.entries(counts).filter(([, count]) => count > 0);
      console.error('\nRefusing to seed: the database already contains data.');
      console.error(
        nonEmpty.map(([table, count]) => `  ${table}: ${count}`).join('\n'),
      );
      console.error(
        '\nThis seed only fills an empty database. To wipe and reseed, run:\n' +
          '  SEED_RESET=true pnpm seed\n' +
          'That TRUNCATEs every table. Check the counts above first.',
      );
      process.exit(1);
    }

    console.log('SEED_RESET=true — truncating every table…');
    await this.resetDatabase();
  }

  private async resetDatabase() {
    const tables = this.dataSource.entityMetadatas
      .map((metadata) => `"${metadata.tableName}"`)
      .join(', ');
    await this.dataSource.query(
      `TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE;`,
    );
    console.log('Database cleared');
  }

  //TODO ==================== UNSPLASH ====================

  private async searchUnsplash(
    query: string,
    perPage: number,
    orientation: 'landscape' | 'squarish' | 'portrait' = 'landscape',
  ): Promise<UnsplashPhoto[]> {
    await mkdir(this.cacheDir, { recursive: true });

    const slug = query.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const cacheFile = join(this.cacheDir, `${slug}.json`);
    const refresh = process.env.SEED_REFRESH_UNSPLASH === 'true';

    if (!refresh && existsSync(cacheFile)) {
      const cached = JSON.parse(
        await readFile(cacheFile, 'utf8'),
      ) as UnsplashCacheEntry;
      console.log(`  cached  "${query}" (${cached.photos.length} photos)`);
      return cached.photos;
    }

    const accessKey = (process.env.UNSPLASH_ACCESS_KEY ?? '')
      .trim()
      .replace(/^["']|["']$/g, '');
    if (!accessKey) {
      throw new Error(
        'UNSPLASH_ACCESS_KEY is not set. Create an app at ' +
          'https://unsplash.com/oauth/applications and add the Access Key to ' +
          'apps/backend/.env.',
      );
    }

    const url = new URL('https://api.unsplash.com/search/photos');
    url.searchParams.set('query', query);
    url.searchParams.set('per_page', String(perPage));
    url.searchParams.set('orientation', orientation);
    url.searchParams.set('content_filter', 'high');

    const response = await fetch(url, {
      headers: { Authorization: `Client-ID ${accessKey}` },
      signal: AbortSignal.timeout(20_000),
    });
    this.unsplashRequests++;

    if (!response.ok) {
      const body = await response.text();
      if (response.status === 403) {
        throw new Error(
          'Unsplash rate limit reached (403). Demo apps allow 50 requests/hour. ' +
            'Cached topics still work; retry later or apply for production access.\n' +
            body.slice(0, 200),
        );
      }
      throw new Error(
        `Unsplash search failed for "${query}": ${response.status} ${body.slice(0, 200)}`,
      );
    }

    const payload = (await response.json()) as { results: UnsplashPhoto[] };
    //* Unsplash+ results need a paid licence — skip them. Demo apps return none,
    //* but keep the filter so a production key behaves the same.
    const photos = payload.results.filter((photo) => !('plus' in photo));

    const entry: UnsplashCacheEntry = {
      query,
      fetchedAt: new Date().toISOString(),
      photos,
    };
    await writeFile(cacheFile, JSON.stringify(entry, null, 2));

    const remaining = response.headers.get('x-ratelimit-remaining');
    console.log(
      `  fetched "${query}" (${photos.length} photos, ${remaining ?? '?'} requests left this hour)`,
    );

    return photos;
  }

  private async fetchUnsplashLibrary() {
    console.log('Fetching photography from Unsplash…');
    for (const topic of TOPICS) {
      this.photosByTopic.set(
        topic.slug,
        await this.searchUnsplash(topic.query, 12, 'landscape'),
      );
    }
    this.portraits = await this.searchUnsplash(
      'portrait person natural light',
      30,
      'squarish',
    );
    console.log(`Unsplash requests used this run: ${this.unsplashRequests}`);
  }

  private takePhotos(topicSlug: string, count: number): UnsplashPhoto[] {
    const photos = this.photosByTopic.get(topicSlug) ?? [];
    if (photos.length === 0 || count === 0) return [];

    const start = this.photoCursor.get(topicSlug) ?? 0;
    const taken: UnsplashPhoto[] = [];

    for (
      let offset = 0;
      offset < photos.length && taken.length < count;
      offset++
    ) {
      const photo = photos[(start + offset) % photos.length];
      if (taken.some((item) => item.id === photo.id)) continue;
      taken.push(photo);
      this.attribution.set(photo.id, photo);
    }

    this.photoCursor.set(topicSlug, start + taken.length);
    return taken;
  }

  private nextPortrait(): UnsplashPhoto | undefined {
    if (this.portraits.length === 0) return undefined;
    const photo = this.portraits[this.portraitCursor % this.portraits.length];
    this.portraitCursor++;
    this.attribution.set(photo.id, photo);
    return photo;
  }

  private attributionLine(photos: UnsplashPhoto[]): string {
    const names = [...new Set(photos.map((photo) => photo.user.name))];
    if (names.length === 0) return '';
    if (names.length === 1) return `Photo by ${names[0]} on Unsplash`;

    const last = names.pop();
    return `Photos by ${names.join(', ')} and ${last} on Unsplash`;
  }

  private async writeAttributionManifest() {
    await mkdir(this.cacheDir, { recursive: true });

    //* Unsplash guidelines: links back to Unsplash must carry utm attribution.
    const withUtm = (url: string) =>
      `${url}${url.includes('?') ? '&' : '?'}utm_source=echo&utm_medium=referral`;

    const manifest = [...this.attribution.values()]
      .map((photo) => ({
        id: photo.id,
        photographer: photo.user.name,
        photographerUsername: photo.user.username,
        photographerUrl: withUtm(photo.user.links.html),
        photoUrl: withUtm(photo.links.html),
        imageUrl: photo.urls.regular,
      }))
      .sort((a, b) => a.photographer.localeCompare(b.photographer));

    await writeFile(
      join(this.cacheDir, 'attribution.json'),
      JSON.stringify(manifest, null, 2),
    );
    console.log(
      `Attribution manifest: ${manifest.length} photos -> scripts/.cache/unsplash/attribution.json`,
    );
  }

  //TODO ==================== USERS ====================

  async createUsers(): Promise<User[]> {
    console.log('Creating users…');
    const userRepository = this.dataSource.getRepository(User);
    const passwordHash = await argon2.hash(this.demoPassword);

    const users = PERSONAS.map((persona) => {
      const portrait = this.nextPortrait();
      return userRepository.create({
        username: persona.username,
        email: `${persona.username.replace(/_/g, '.')}@example.com`,
        passwordHash,
        firstName: persona.firstName,
        lastName: persona.lastName,
        bio: persona.bio,
        avatar: portrait?.urls.small,
        //* Intentionally left null: the avatar is hotlinked from Unsplash, and a
        //* non-null public id makes the users service call Cloudinary on avatar
        //* change/account deletion, which fails for an asset it does not own.
        avatarPublicId: undefined,
        website: persona.website,
        location: persona.location,
        emailVerified: true,
        role: persona.role ?? UserRole.USER,
        isModerator: persona.isModerator ?? false,
      });
    });

    await userRepository.save(users);
    console.log(`Created ${users.length} users`);
    return users;
  }

  async createNotificationPreferences(users: User[]) {
    console.log('Creating notification preferences…');
    const prefRepo = this.dataSource.getRepository(NotificationPreferences);

    const prefs = users.map((user) =>
      prefRepo.create({
        user,
        userId: user.id,
        //? In-app and push stay on; email stays off so a demo never sends mail.
        emailLikes: false,
        emailReplies: false,
        emailReposts: false,
        emailFollows: false,
        emailMentions: false,
        emailSystem: false,
        emailDigest: false,
        deliveryTiming: 'digest',
      }),
    );

    await prefRepo.save(prefs);
    console.log(`Created ${prefs.length} notification preference rows`);
  }

  //TODO ==================== FOLLOWS ====================

  async createFollows(users: User[]): Promise<Follow[]> {
    console.log('Creating follows…');
    const followRepo = this.dataSource.getRepository(Follow);
    const follows: Follow[] = [];

    for (const user of users) {
      const others = users.filter((candidate) => candidate.id !== user.id);
      const targets = faker.helpers.arrayElements(
        others,
        faker.number.int({ min: 8, max: this.MAX_FOLLOWS_PER_USER }),
      );

      for (const target of targets) {
        follows.push(
          followRepo.create({
            follower: user,
            followerId: user.id,
            following: target,
            followingId: target.id,
            createdAt: faker.date.between({
              from: new Date(Date.now() - 1000 * 60 * 60 * 24 * 300),
              to: new Date(),
            }),
          }),
        );
      }
    }

    await followRepo.save(follows);
    console.log(`Created ${follows.length} follows`);
    return follows;
  }

  //TODO ==================== POSTS ====================

  async createPosts(
    users: User[],
  ): Promise<{ posts: Post[]; mentions: Mention[] }> {
    console.log('Creating posts…');
    const postRepo = this.dataSource.getRepository(Post);
    const mediaRepo = this.dataSource.getRepository(Media);
    const hashtagRepo = this.dataSource.getRepository(Hashtag);
    const postHashtagRepo = this.dataSource.getRepository(PostHashtag);
    const mentionRepo = this.dataSource.getRepository(Mention);

    const authorByUsername = new Map(
      users.map((user) => [user.username, user]),
    );
    const posts: Post[] = [];
    const mediaPlan: {
      post: Post;
      photos: UnsplashPhoto[];
      createdAt: Date;
    }[] = [];
    const mentions: Mention[] = [];
    //* `Repository.create()` deep-copies relation objects, so a Mention built
    //* before its Post is inserted holds a copy without an id. Keep the real
    //* Post alongside it and re-point the relation once ids exist.
    const mentionPlans: { mention: Mention; post: Post }[] = [];
    const hashtagCache = new Map<string, Hashtag>();
    const hashtagUsage = new Map<string, Date[]>();
    const hashtagLinks: { post: Post; hashtag: Hashtag }[] = [];

    for (const persona of PERSONAS) {
      const author = authorByUsername.get(persona.username);
      if (!author) continue;

      for (let index = 0; index < this.POSTS_PER_USER; index++) {
        //* Every persona posts mostly inside their own interests; the third slot
        //* is always text-only so the feed is not wall-to-wall photos.
        const topicSlug =
          persona.interests[index % persona.interests.length] ??
          faker.helpers.arrayElement(TOPICS).slug;
        const topic =
          TOPICS.find((item) => item.slug === topicSlug) ?? TOPICS[0];
        const wantsMedia = index !== 2 && chance(0.72);
        const photos = wantsMedia
          ? this.takePhotos(topicSlug, faker.number.int({ min: 1, max: 3 }))
          : [];

        const caption =
          photos.length > 0
            ? faker.helpers.arrayElement(topic.captions)
            : faker.helpers.arrayElement(TEXT_POSTS[persona.voice]);

        const tags = chance(0.55)
          ? faker.helpers.arrayElements(
              topic.tags,
              faker.number.int({ min: 1, max: 2 }),
            )
          : [];

        const mentionTarget =
          chance(0.1) && users.length > 1
            ? faker.helpers.arrayElement(
                users.filter((user) => user.id !== author.id),
              )
            : undefined;

        const parts = [caption];
        if (tags.length > 0) parts.push(tags.map((tag) => `#${tag}`).join(' '));
        if (photos.length > 0) parts.push(this.attributionLine(photos));
        if (mentionTarget) parts.push(`@${mentionTarget.username}`);

        const createdAt =
          index < 2
            ? faker.date.recent({ days: 10 })
            : faker.date.between({
                from: new Date(Date.now() - 1000 * 60 * 60 * 24 * 260),
                to: new Date(),
              });

        const post = postRepo.create({
          content: parts.join('\n\n'),
          visibility: chance(0.15)
            ? PostVisibility.FOLLOWERS
            : PostVisibility.PUBLIC,
          author,
          authorId: author.id,
          viewCount: faker.number.int({ min: 30, max: 4200 }),
          mediaCount: photos.length,
          createdAt,
        });
        posts.push(post);
        mediaPlan.push({ post, photos, createdAt });

        for (const tag of tags) {
          const hashtag = this.hashtagFor(tag, hashtagRepo, hashtagCache);
          hashtagLinks.push({ post, hashtag });
          const dates = hashtagUsage.get(tag) ?? [];
          dates.push(createdAt);
          hashtagUsage.set(tag, dates);
        }

        if (mentionTarget) {
          const mention = mentionRepo.create({
            mentionedUser: mentionTarget,
            author,
            read: chance(0.6),
            createdAt,
          });
          mentions.push(mention);
          mentionPlans.push({ mention, post });
        }
      }
    }

    //* Oldest first so ids and createdAt values read chronologically.
    posts.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    await postRepo.save(posts);

    //* Now that every Post has an id, point the mentions at the persisted rows
    //* so `mention.post_id` (and the notification built from it) is not null.
    for (const { mention, post } of mentionPlans) {
      mention.post = post;
    }

    const media = mediaPlan.flatMap(({ post, photos, createdAt }) =>
      photos.map((photo) =>
        mediaRepo.create({
          post,
          postId: post.id,
          mediaUrl: photo.urls.regular,
          //* Not a Cloudinary asset. Every deletion path uses Promise.allSettled,
          //* so a failed Cloudinary destroy can never break post deletion.
          publicId: `unsplash:${photo.id}`,
          resourceType: MediaResourceType.IMAGE,
          width: photo.width,
          height: photo.height,
          durationMs: null,
          //* Unsplash's search API does not expose byte size.
          bytes: null,
          format: 'jpg',
          editSpec: null,
          createdAt,
        }),
      ),
    );
    await mediaRepo.save(media);

    for (const [tag, dates] of hashtagUsage) {
      const hashtag = hashtagCache.get(tag);
      if (!hashtag) continue;
      hashtag.usageCount = dates.length;
      hashtag.postCount = dates.length;
      hashtag.lastUsedAt = dates.sort((a, b) => b.getTime() - a.getTime())[0];
      hashtag.trendScore = dates.length * faker.number.int({ min: 8, max: 40 });
    }
    await hashtagRepo.save([...hashtagCache.values()]);

    await postHashtagRepo.save(
      hashtagLinks.map(({ post, hashtag }) =>
        postHashtagRepo.create({
          post,
          postId: post.id,
          hashtag,
          hashtagId: hashtag.id,
        }),
      ),
    );
    await mentionRepo.save(mentions);

    console.log(
      `Created ${posts.length} posts, ${media.length} media rows, ` +
        `${hashtagLinks.length} hashtag links, ${mentions.length} mentions`,
    );
    return { posts, mentions };
  }

  private hashtagFor(
    tag: string,
    repo: Repository<Hashtag>,
    cache: Map<string, Hashtag>,
  ): Hashtag {
    const existing = cache.get(tag);
    if (existing) return existing;

    const hashtag = repo.create({ tag, lastUsedAt: new Date() });
    cache.set(tag, hashtag);
    return hashtag;
  }

  //TODO ==================== ENGAGEMENT ====================

  async createEngagement(users: User[], posts: Post[]) {
    console.log('Creating engagement…');
    const likeRepo = this.dataSource.getRepository(Like);
    const bookmarkRepo = this.dataSource.getRepository(Bookmark);
    const repostRepo = this.dataSource.getRepository(Repost);
    const replyRepo = this.dataSource.getRepository(Reply);

    const likes: Like[] = [];
    const bookmarks: Bookmark[] = [];
    const reposts: Repost[] = [];
    const replies: Reply[] = [];
    const likePlans: { post: Post; liker: User; createdAt: Date }[] = [];
    const repostPlans: { post: Post; reposter: User; createdAt: Date }[] = [];
    const replyPlans: {
      post: Post;
      replier: User;
      createdAt: Date;
      content: string;
      reply: Reply;
    }[] = [];
    const counters = new Map<
      string,
      { likes: number; replies: number; reposts: number }
    >();

    for (const post of posts) {
      const others = users.filter((user) => user.id !== post.authorId);
      const counter = { likes: 0, replies: 0, reposts: 0 };
      counters.set(post.id, counter);

      const likers = faker.helpers.arrayElements(
        others,
        faker.number.int({ min: 0, max: 12 }),
      );
      for (const liker of likers) {
        const createdAt = faker.date.between({
          from: post.createdAt,
          to: new Date(),
        });
        likes.push(
          likeRepo.create({
            post,
            postId: post.id,
            user: liker,
            userId: liker.id,
            createdAt,
          }),
        );
        likePlans.push({ post, liker, createdAt });
      }
      counter.likes = likers.length;

      if (chance(0.18)) {
        const bookmarkers = faker.helpers.arrayElements(
          others,
          faker.number.int({ min: 1, max: 3 }),
        );
        for (const bookmarker of bookmarkers) {
          bookmarks.push(
            bookmarkRepo.create({
              post,
              postId: post.id,
              user: bookmarker,
              userId: bookmarker.id,
              createdAt: faker.date.between({
                from: post.createdAt,
                to: new Date(),
              }),
            }),
          );
        }
      }

      if (chance(0.14)) {
        const reposters = faker.helpers.arrayElements(
          others,
          faker.number.int({ min: 1, max: 2 }),
        );
        for (const reposter of reposters) {
          const createdAt = faker.date.between({
            from: post.createdAt,
            to: new Date(),
          });
          reposts.push(
            repostRepo.create({
              originalPost: post,
              originalPostId: post.id,
              user: reposter,
              userId: reposter.id,
              content: chance(0.25)
                ? faker.helpers.arrayElement(REPLY_LINES)
                : undefined,
              createdAt,
            }),
          );
          repostPlans.push({ post, reposter, createdAt });
        }
        counter.reposts = reposters.length;
      }

      const repliers = faker.helpers.arrayElements(
        others,
        faker.number.int({ min: 0, max: 4 }),
      );
      for (const replier of repliers) {
        const createdAt = faker.date.between({
          from: post.createdAt,
          to: new Date(),
        });
        const content = faker.helpers.arrayElement(REPLY_LINES);
        const reply = replyRepo.create({
          content,
          post,
          postId: post.id,
          author: replier,
          authorId: replier.id,
          createdAt,
        });
        replies.push(reply);
        replyPlans.push({ post, replier, createdAt, content, reply });
      }
      counter.replies = repliers.length;
    }

    //* Rows first, then notifications: a notification needs the row's real id
    //* (when it references one), and ids only exist after the insert.
    await likeRepo.save(likes);
    await bookmarkRepo.save(bookmarks);
    await repostRepo.save(reposts);
    await replyRepo.save(replies);

    for (const { post, liker, createdAt } of likePlans) {
      this.queueNotification({
        type: NotificationType.LIKE,
        recipientId: post.authorId,
        actorId: liker.id,
        postId: post.id,
        createdAt,
      });
    }

    for (const { post, reposter, createdAt } of repostPlans) {
      this.queueNotification({
        type: NotificationType.REPOST,
        recipientId: post.authorId,
        actorId: reposter.id,
        postId: post.id,
        createdAt,
      });
    }

    for (const { post, replier, createdAt, content, reply } of replyPlans) {
      this.queueNotification({
        type: NotificationType.REPLY,
        recipientId: post.authorId,
        actorId: replier.id,
        postId: post.id,
        //* Saved above, so the id exists — this is what deep-links the
        //* notification to the reply itself rather than the whole post.
        replyId: reply.id,
        createdAt,
        metadata: { content },
      });
    }

    for (const post of posts) {
      const counter = counters.get(post.id);
      if (!counter) continue;
      post.likeCount = counter.likes;
      post.replyCount = counter.replies;
      post.repostCount = counter.reposts;
    }
    await this.dataSource.getRepository(Post).save(posts);

    console.log(
      `Created ${likes.length} likes, ${bookmarks.length} bookmarks, ` +
        `${reposts.length} reposts, ${replies.length} replies`,
    );
  }

  //TODO ==================== NOTIFICATIONS ====================

  private queueNotification(input: NewNotification) {
    const dedupeKey = buildNotificationDedupeKey({
      type: input.type,
      recipientId: input.recipientId,
      actorId: input.actorId,
      postId: input.postId,
      replyId: input.replyId,
      messageId: input.messageId,
    });

    if (this.notificationKeys.has(dedupeKey)) return;
    this.notificationKeys.add(dedupeKey);

    this.notifications.push(
      this.dataSource.getRepository(Notification).create({
        dedupeKey,
        type: input.type,
        recipientId: input.recipientId,
        actorId: input.actorId,
        postId: input.postId,
        replyId: input.replyId,
        conversationId: input.conversationId,
        messageId: input.messageId,
        read: chance(0.45),
        metadata: input.metadata,
        createdAt: input.createdAt,
      }),
    );
  }

  queueMentionNotifications(mentions: Mention[]) {
    for (const mention of mentions) {
      if (mention.mentionedUser.id === mention.author.id) continue;
      this.queueNotification({
        type: NotificationType.MENTION,
        recipientId: mention.mentionedUser.id,
        actorId: mention.author.id,
        postId: mention.post.id,
        createdAt: mention.createdAt,
      });
    }
  }

  queueFollowNotifications(follows: Follow[]) {
    //* 60 is enough to populate the notification pane without burying everything
    //* else; dedupe would collapse any duplicate pair anyway.
    for (const follow of follows.slice(-60)) {
      this.queueNotification({
        type: NotificationType.FOLLOW,
        recipientId: follow.followingId,
        actorId: follow.followerId,
        createdAt: follow.createdAt,
      });
    }
  }

  async saveNotifications() {
    //* Chunked: one INSERT with ~1000 rows of jsonb parameters can exceed the
    //* parameter limit on a proxied connection.
    const chunkSize = 200;
    for (let i = 0; i < this.notifications.length; i += chunkSize) {
      await this.dataSource
        .getRepository(Notification)
        .save(this.notifications.slice(i, i + chunkSize));
    }
    console.log(`Created ${this.notifications.length} notifications`);
  }

  //TODO ==================== CHAT ====================

  async createChats(users: User[]) {
    console.log('Creating conversations…');
    const conversationRepo = this.dataSource.getRepository(Conversation);
    const participantRepo = this.dataSource.getRepository(
      ConversationParticipant,
    );
    const messageRepo = this.dataSource.getRepository(Message);
    const receiptRepo = this.dataSource.getRepository(MessageReadReceipt);
    const reactionRepo = this.dataSource.getRepository(MessageReaction);

    const userByUsername = new Map(users.map((user) => [user.username, user]));
    let createdConversations = 0;
    let createdMessages = 0;

    for (const script of CHATS) {
      const participants = script.participants
        .map((username) => userByUsername.get(username))
        .filter((user): user is User => Boolean(user));

      if (participants.length < 2) {
        console.warn(
          `  skipping chat "${script.name ?? script.type}": missing participants`,
        );
        continue;
      }

      const creator = userByUsername.get(script.admin) ?? participants[0];
      const createdAt = faker.date.recent({ days: 20 });

      const conversation = conversationRepo.create({
        type: script.type,
        name: script.name,
        createdBy: creator,
        createdById: creator.id,
        lastMessageAt: createdAt,
        metadata: {},
      });
      await conversationRepo.save(conversation);

      const participantRows = await participantRepo.save(
        participants.map((user) =>
          participantRepo.create({
            conversation,
            conversationId: conversation.id,
            user,
            userId: user.id,
            isActive: true,
            isAdmin: user.username === script.admin,
            joinedAt: createdAt,
          }),
        ),
      );

      const messages: Message[] = [];
      let cursor = createdAt.getTime();

      for (const line of script.messages) {
        const sender = userByUsername.get(line.from);
        if (!sender) continue;

        cursor +=
          line.gapMinutes * 60_000 + faker.number.int({ min: 0, max: 90_000 });
        messages.push(
          messageRepo.create({
            content: line.text,
            type: MessageType.TEXT,
            conversation,
            conversationId: conversation.id,
            sender,
            senderId: sender.id,
            clientMessageId: null,
            media: null,
            metadata: {},
            createdAt: new Date(cursor),
          }),
        );
      }

      if (messages.length === 0) continue;
      await messageRepo.save(messages);
      createdConversations++;
      createdMessages += messages.length;

      const receipts: MessageReadReceipt[] = [];
      const reactions: MessageReaction[] = [];
      let unreadTotal = 0;

      for (const participant of participantRows) {
        const received = messages.filter(
          (message) => message.senderId !== participant.userId,
        );
        const unread = received.slice(
          received.length - faker.number.int({ min: 0, max: 2 }),
        );
        const unreadIds = new Set(unread.map((message) => message.id));

        for (const message of received) {
          if (unreadIds.has(message.id)) continue;
          receipts.push(
            receiptRepo.create({
              message,
              messageId: message.id,
              userId: participant.userId,
              readAt: new Date(
                message.createdAt.getTime() +
                  faker.number.int({ min: 30_000, max: 600_000 }),
              ),
            }),
          );
        }

        participant.unreadCount = unread.length;
        participant.lastReadAt =
          unread.length > 0
            ? unread[0].createdAt
            : new Date(
                messages[messages.length - 1].createdAt.getTime() + 60_000,
              );
        unreadTotal += unread.length;

        for (const message of unread) {
          this.queueNotification({
            type: NotificationType.MESSAGE,
            recipientId: participant.userId,
            actorId: message.senderId,
            conversationId: conversation.id,
            messageId: message.id,
            createdAt: message.createdAt,
            metadata: { content: message.content },
          });
        }

        if (chance(0.18) && received.length > 0) {
          const target = faker.helpers.arrayElement(received);
          reactions.push(
            reactionRepo.create({
              message: target,
              messageId: target.id,
              userId: participant.userId,
              emoji: faker.helpers.arrayElement(['❤️', '🔥', '👏', '😂']),
              reactedAt: new Date(target.createdAt.getTime() + 120_000),
            }),
          );
        }
      }

      //* A message counts as READ once every *other* participant has a receipt.
      for (const message of messages) {
        const readers = receipts.filter(
          (receipt) => receipt.messageId === message.id,
        ).length;
        message.status =
          readers >= participantRows.length - 1
            ? MessageStatus.READ
            : MessageStatus.DELIVERED;
      }
      await messageRepo.save(messages);

      const lastMessage = messages[messages.length - 1];
      conversation.lastMessage = lastMessage;
      conversation.lastMessageId = lastMessage.id;
      conversation.lastMessageAt = lastMessage.createdAt;
      conversation.messageCount = messages.length;
      conversation.unreadCount = unreadTotal;
      await conversationRepo.save(conversation);

      await participantRepo.save(participantRows);
      if (receipts.length > 0) await receiptRepo.save(receipts);
      if (reactions.length > 0) await reactionRepo.save(reactions);
    }

    console.log(
      `Created ${createdConversations} conversations and ${createdMessages} messages`,
    );
  }

  //TODO ==================== MAIN ====================

  async seed() {
    console.log('Starting database seeding…\n');
    //* Deterministic dataset: same personas, same engagement, same chat order.
    faker.seed(20261103);

    await this.fetchUnsplashLibrary();

    if (process.env.SEED_FETCH_ONLY === 'true') {
      //* Nothing is assigned to posts in this mode, so record every photo the
      //* cache now holds — the manifest should still credit all of them.
      for (const photos of this.photosByTopic.values()) {
        for (const photo of photos) this.attribution.set(photo.id, photo);
      }
      for (const photo of this.portraits) this.attribution.set(photo.id, photo);
      await this.writeAttributionManifest();
      console.log('\nSEED_FETCH_ONLY=true — cache warmed, no database writes.');
      return;
    }

    await this.assertSafeToRun();

    const users = await this.createUsers();
    await this.createNotificationPreferences(users);
    const follows = await this.createFollows(users);

    const { posts, mentions } = await this.createPosts(users);
    await this.createEngagement(users, posts);
    this.queueMentionNotifications(mentions);
    this.queueFollowNotifications(follows);
    await this.createChats(users);

    await this.saveNotifications();
    await this.writeAttributionManifest();

    console.log('\nSeeding complete.');
    //* Table names come from TypeORM (mostly singular, e.g. `post`, `like`), so
    //* print whatever the metadata actually reported instead of a hardcoded list.
    const counts = await this.countExistingRows();
    for (const [table, count] of Object.entries(counts)
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => a.localeCompare(b))) {
      console.log(`  ${table}: ${count}`);
    }

    console.log('\nDemo accounts:');
    console.log('  demo@example.com');
    console.log('  admin@example.com');
    console.log(
      process.env.SEED_PASSWORD
        ? '  password: the SEED_PASSWORD value from .env'
        : '  password: EchoDemo123!  (set SEED_PASSWORD to change it)',
    );
  }
}

//TODO ==================== HELPERS ====================

function chance(probability: number): boolean {
  return faker.number.float({ min: 0, max: 1 }) < probability;
}

//TODO ==================== RUN ====================

async function runSeed() {
  const seeder = new DatabaseSeeder();

  try {
    const fetchOnly = process.env.SEED_FETCH_ONLY === 'true';
    if (!fetchOnly) {
      await seeder.initialize();
    }
    await seeder.seed();
  } catch (error) {
    console.error(
      '\nSeed failed:',
      error instanceof Error ? error.message : error,
    );
    if (
      error instanceof Error &&
      error.stack &&
      process.env.SEED_DEBUG === 'true'
    ) {
      console.error(error.stack);
    }
    process.exitCode = 1;
  } finally {
    await seeder.destroy();
  }
}

if (require.main === module) {
  void runSeed();
}

export { DatabaseSeeder };
