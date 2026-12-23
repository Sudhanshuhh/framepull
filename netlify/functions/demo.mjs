export default async () => {
  const demoPhotos = [
    { id: 'demo-01', name: 'DSC_0412_rooftop_toast.jpg', file: '/demo/DSC_0412_rooftop_toast.jpg', subfolder: 'Golden Hour', capturedAt: '2026-10-18T17:42:00Z', size: 846000 },
    { id: 'demo-02', name: 'DSC_0419_courtyard_portrait.jpg', file: '/demo/DSC_0419_courtyard_portrait.jpg', subfolder: 'Golden Hour', capturedAt: '2026-10-18T16:15:00Z', size: 836000 },
    { id: 'demo-04', name: 'DSC_0433_acoustic_corner.jpg', file: '/demo/DSC_0433_acoustic_corner.jpg', subfolder: 'Golden Hour', capturedAt: '2026-10-18T16:48:00Z', size: 894000 },
    { id: 'demo-07', name: 'DSC_0457_golden_bougainvillea.jpg', file: '/demo/DSC_0457_golden_bougainvillea.jpg', subfolder: 'Golden Hour', capturedAt: '2026-10-18T17:02:00Z', size: 822000 },
    { id: 'demo-03', name: 'DSC_0428_marigold_duo.jpg', file: '/demo/DSC_0428_marigold_duo.jpg', subfolder: 'Courtyard Dinner', capturedAt: '2026-10-18T18:05:00Z', size: 866000 },
    { id: 'demo-05', name: 'DSC_0441_candlelight_dinner.jpg', file: '/demo/DSC_0441_candlelight_dinner.jpg', subfolder: 'Courtyard Dinner', capturedAt: '2026-10-18T19:22:00Z', size: 838000 },
    { id: 'demo-09', name: 'DSC_0471_table_setting.jpg', file: '/demo/DSC_0471_table_setting.jpg', subfolder: 'Courtyard Dinner', capturedAt: '2026-10-18T15:50:00Z', size: 995000 },
    { id: 'demo-06', name: 'DSC_0450_twilight_terrace.jpg', file: '/demo/DSC_0450_twilight_terrace.jpg', subfolder: 'Night Send-Off', capturedAt: '2026-10-18T18:34:00Z', size: 738000 },
    { id: 'demo-08', name: 'DSC_0464_family_blessings.jpg', file: '/demo/DSC_0464_family_blessings.jpg', subfolder: 'Night Send-Off', capturedAt: '2026-10-18T19:45:00Z', size: 877000 },
    { id: 'demo-10', name: 'DSC_0488_sparklers_sendoff.jpg', file: '/demo/DSC_0488_sparklers_sendoff.jpg', subfolder: 'Night Send-Off', capturedAt: '2026-10-18T21:10:00Z', size: 792000 },
  ].map((p) => ({
    ...p,
    mimeType: 'image/jpeg',
    thumbUrl: p.file,
    fullUrl: p.file,
    downloadUrl: p.file,
    source: 'demo',
  }));

  const sampleSelfies = [
    { id: 'maya', name: 'Maya', avatar: '/demo/selfie_maya.jpg', hint: 'Curly hair · cream kurta' },
    { id: 'arjun', name: 'Arjun', avatar: '/demo/selfie_arjun.jpg', hint: 'Glasses · olive shirt' },
    { id: 'elena', name: 'Elena', avatar: '/demo/selfie_elena.jpg', hint: 'Auburn hair · navy blouse' },
  ];

  return Response.json({
    folderName: 'Udaipur Courtyard Reception (Sample)',
    folderId: 'demo-courtyard-2026',
    mode: 'demo',
    files: demoPhotos,
    subfolders: [
      { id: 'demo-golden', name: 'Golden Hour' },
      { id: 'demo-dinner', name: 'Courtyard Dinner' },
      { id: 'demo-night', name: 'Night Send-Off' },
    ],
    sampleSelfies,
  });
};

export const config = {
  path: '/api/demo',
};
