// SPDX-License-Identifier: AGPL-3.0-only
// Okabe–Ito values are documented in Nature's public research figure guide.
// Other named palettes below are original Gourgen color arrangements.
export const PALETTES=[
  {id:'default',name:'Studio',description:'A broad working set with neutrals and strong accents.',colors:['#ffffff','#e5e7eb','#a7adb7','#616977','#202631','#000000','#b51f3a','#e05a47','#f0a348','#edce59','#7d9c50','#32795e','#3d9da4','#2b78bc','#3155a6','#6855a5','#a162a0','#c58c72']},
  {id:'scientific',name:'Scientific · Okabe–Ito',description:'Eight established categorical colors. Pair color with labels or shapes.',colors:['#000000','#e69f00','#56b4e9','#009e73','#f0e442','#0072b2','#d55e00','#cc79a7']},
  {id:'ocean',name:'Ocean & ink',description:'Deep navy, clear blues, and restrained teal accents.',colors:['#152b3c','#214b63','#286f8b','#369bb0','#67bcc2','#a6d8d6','#e3f1ed','#f8faf8','#d7e1e9','#9cabb9','#627789','#314b61']},
  {id:'earth',name:'Earth & mineral',description:'Terracotta, sage, clay, and warm paper tones.',colors:['#302e2a','#6a493d','#a76349','#cd8962','#e3b991','#f3e5d2','#faf7f0','#d7dfcf','#a8b6a0','#718c79','#47685b','#244a43']},
  {id:'plum',name:'Plum & gold',description:'Plum and aubergine with quiet gold and rose accents.',colors:['#29243a','#504363','#79628a','#a68bac','#d6c4d7','#f1e9f0','#fbf8f1','#e6d8a4','#c8ab58','#997b35','#b8767d','#5c788a']},
  {id:'teal',name:'Sequential · Teal',description:'Light to dark for an ordered series.',colors:['#edf7f3','#d5ece5','#b4dcd3','#8ac6bd','#5baaa4','#358b8c','#236a70','#194a53','#122e39']},
  {id:'blue',name:'Sequential · Blue',description:'A clean, restrained blue progression.',colors:['#f0f5fc','#dbe8f6','#bdd4ee','#94b8e0','#6698ce','#427ab5','#2b5f96','#1c456f','#132e4a']},
  {id:'diverging',name:'Diverging · Blue & orange',description:'Two directions around a light neutral midpoint.',colors:['#234b74','#3b78a6','#75a9c8','#b8d3df','#f4f2ed','#e8cfb3','#dba16e','#bd7044','#86432e']},
  {id:'gray',name:'Grayscale',description:'Neutral tones for print and supporting information.',colors:['#ffffff','#eeeeee','#dddddd','#cccccc','#bbbbbb','#aaaaaa','#999999','#888888','#777777','#666666','#555555','#444444','#333333','#222222','#111111','#000000']}
];
export const paletteById=id=>PALETTES.find(p=>p.id===id)||PALETTES[0];
