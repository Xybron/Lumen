import sharp from 'sharp';

// sharp picks a decoder from a file's bytes, not its name, so an upload called
// photo.jpg could reach any bundled decoder (SVG, TIFF, HEIF...). Lumen only
// accepts these four image types; every other decoder is switched off for the
// whole process. Drawing text and creating blank images are not decoders.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({ operation: ['VipsForeignLoadPng', 'VipsForeignLoadJpeg', 'VipsForeignLoadWebp', 'VipsForeignLoadNsgif'] });

export default sharp;
