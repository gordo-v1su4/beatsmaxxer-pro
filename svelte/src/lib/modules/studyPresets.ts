// Each mode is shared by the WGSL switch and its uniform. Presets set amount,
// the effect-specific lens/material control, and wet mix respectively.
export const studyLooks = {
  fluted: { mode:9, name:'FLUTED GLASS', hint:'Refract the edges through curved glass on each bass note', color:'#85d3df', param:'Pitch',
    presets:[['Reeded lens',81,62,94],['Fine ribs',72,18,82],['Ice curtain',98,84,100],['Clear center',47,45,78]] },
  grating: { mode:10, name:'DIFFRACTION', hint:'Split hot highlights into spectral orders on high-frequency hits', color:'#e6b7ee', param:'Spread',
    presets:[['Spectral rays',88,48,95],['Pearl streak',67,17,88],['Laser fan',97,93,100],['Cold star',59,70,72]] },
  polar: { mode:11, name:'POLAR GLASS', hint:'Move pressure fringes along the shot contours with the vocal', color:'#80e3c4', param:'Stress',
    presets:[['Crossed light',80,57,87],['Night vision',75,19,78],['Petrol',96,89,95],['Edge stain',49,71,69]] },
  offset: { mode:12, name:'OFFSET PRESS', hint:'Misregister four rotated ink screens on percussion', color:'#ff987e', param:'Dot pitch',
    presets:[['Four colour',93,48,96],['Fine proof',76,14,90],['Fly poster',99,88,100],['Key plate',87,65,77]] },
  fiber: { mode:13, name:'FIBER RELAY', hint:'Focus synth notes into a field of hexagonal glass cores', color:'#a6baff', param:'Core size',
    presets:[['Live wall',92,58,100],['Woven light',75,9,86],['Arena LED',95,94,100],['Wire glass',71,36,83]] },
  titanium: { mode:14, name:'TITANIUM', hint:'Light a metallic relief from the image and shift its oxide film with the music', color:'#f1c586', param:'Oxide',
    presets:[['Liquid alloy',83,47,90],['Rose foil',65,18,83],['Heat bloom',94,82,100],['Mercury',91,0,97]] }
} as const;
