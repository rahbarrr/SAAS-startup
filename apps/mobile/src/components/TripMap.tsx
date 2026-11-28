import React from "react";
import { Platform } from "react-native";
import MapView, { Marker, Polyline } from "react-native-maps";
import type { MobileTripStop } from "../types";

export function TripMap({ stops }: { stops: MobileTripStop[] }) {
  const points = stops.flatMap(stop => {
    const { latitude, longitude } = stop;
    if (latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180) return [];
    return [{stop, coordinate: {latitude, longitude}}];
  });
  if (!points.length || (Platform.OS === "android" && !process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY)) return null;
  const coordinates = points.map(point => point.coordinate);
  const latitudes = coordinates.map(point => point.latitude);
  const longitudes = coordinates.map(point => point.longitude);
  const north = Math.max(...latitudes), south = Math.min(...latitudes);
  const east = Math.max(...longitudes), west = Math.min(...longitudes);
  return <MapView style={{height: 220}} accessibilityLabel="Planned stops in visit order" initialRegion={{latitude: (north+south)/2, longitude: (east+west)/2, latitudeDelta: Math.max(0.015,(north-south)*1.3), longitudeDelta: Math.max(0.015,(east-west)*1.3)}}>
    {coordinates.length > 1 && <Polyline coordinates={coordinates} strokeWidth={3} strokeColor="#275747" />}
    {points.map(({stop, coordinate}) => <Marker key={stop.id} coordinate={coordinate} title={stop.storeName}><MapPin number={stop.sequenceNumber}/></Marker>)}
  </MapView>;
}

import { Text } from "react-native";
function MapPin({number}: {number:number}) {
  return <Text style={{backgroundColor:"#234d3c", color:"white", padding:6, borderRadius:12, overflow:"hidden", fontWeight:"bold"}}>{number}</Text>;
}
