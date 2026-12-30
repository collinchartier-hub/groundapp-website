// What the site knows about each partner that is not in the database (partner_programs holds status and locations).
export const PARTNERS = {
  arsenal: {
    slug: 'arsenal',
    name: 'Arsenal Health',          // "your Arsenal Health member code"
    short: 'Arsenal',                // email subject: "from Arsenal and Collin"
    lockup: 'ARSENAL HEALTH',        // "ARSENAL HEALTH × GroundApp"
    css: '/assets/css/arsenal-v1.css',
    androidGrant: true,
    // Third paragraph of the code email, in Collin's voice.
    emailLine: 'Arsenal Health already gives you the cold plunge and the sauna. Breathwork is the tool you carry out the door. Your first year of GroundApp Premium is on me.',
  },
  aion: {
    slug: 'aion',
    name: 'AION',
    short: 'AION',
    lockup: 'AION',
    css: '/assets/css/aion-v1.css',
    emailLine: 'AION builds your strength and your engine. Your breath is the part you steer yourself, and this is the tool you carry out the door. Your first year of GroundApp Premium is on me.',
  },
  traverse: {
    slug: 'traverse',
    name: 'Traverse Fitness',
    short: 'Traverse',
    lockup: 'TRAVERSE',
    css: '/assets/css/traverse-v1.css',
    emailLine: 'Traverse already puts breathwork into the sauna and the cold plunge. GroundApp is how you take it out the door. Your first year of GroundApp Premium is on me.',
  },
  recon: {
    slug: 'recon',
    name: 'RECON Wellness',
    short: 'RECON',
    lockup: 'RECON WELLNESS',
    css: '/assets/css/recon-v1.css',
    emailLine: 'RECON helps you build recovery into your training week. GroundApp gives you guided breathwork to practise alongside that routine, wherever you are. Your first year of GroundApp Premium is on me.',
  },
};
export const partnerConfig = (slug) => (Object.hasOwn(PARTNERS, slug) ? PARTNERS[slug] : null);
